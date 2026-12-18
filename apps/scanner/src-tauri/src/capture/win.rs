//! The real screen: Windows Graphics Capture for pixels, the window list from user32.
//!
//! Windows Graphics Capture is what OBS and Discord use for "window capture". It reads the
//! window's own composition surface, so a window covered by another one, or a borderless or
//! windowed game that GDI would give black, still comes out right. It cannot see an
//! exclusive-fullscreen game; ADR 0020 accepts that.
//!
//! The Scanner is per-monitor DPI aware (tao sets that at startup), so every coordinate
//! below, and the ones Tauri reports, are physical pixels on the virtual desktop.

use std::ffi::c_void;
use std::sync::mpsc::{self, SyncSender};
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, HMONITOR, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
};
use windows::Win32::System::Threading::{
    GetCurrentProcessId, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GWL_EXSTYLE, GetClassNameW, GetWindowLongPtrW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, WS_EX_TRANSPARENT,
};
use windows::core::PWSTR;
use windows_capture::capture::{Context, GraphicsCaptureApiHandler};
use windows_capture::frame::Frame as WgcFrame;
use windows_capture::graphics_capture_api::{GraphicsCaptureApi, InternalCaptureControl};
use windows_capture::monitor::Monitor;
use windows_capture::settings::{
    ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings,
    MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
};
use windows_capture::window::Window;

use super::{CaptureError, Frame, Screen, WindowMeta};
use crate::encode::crop_rgba;
use crate::geometry::Rect;
use crate::pick::{WindowCandidate, process_name_from_path};

/// How long to wait for the first frame of a capture before giving up. A window that never
/// draws (hung, or protected content) must not hang the hotkey.
const FIRST_FRAME_TIMEOUT: Duration = Duration::from_millis(2000);

pub struct WindowsScreen;

impl WindowsScreen {
    pub fn new() -> Self {
        WindowsScreen
    }
}

impl Default for WindowsScreen {
    fn default() -> Self {
        Self::new()
    }
}

/// Takes one frame and stops: the handler sends it down a channel and ends the session.
struct OneFrame {
    tx: SyncSender<Result<Frame, String>>,
}

impl GraphicsCaptureApiHandler for OneFrame {
    type Flags = SyncSender<Result<Frame, String>>;
    type Error = Box<dyn std::error::Error + Send + Sync>;

    fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
        Ok(Self { tx: ctx.flags })
    }

    fn on_frame_arrived(
        &mut self,
        frame: &mut WgcFrame,
        control: InternalCaptureControl,
    ) -> Result<(), Self::Error> {
        let (width, height) = (frame.width(), frame.height());
        let result = frame
            .buffer()
            .map(|buffer| {
                let mut scratch = Vec::new();
                let rgba = buffer.as_nopadding_buffer(&mut scratch).to_vec();
                Frame {
                    width,
                    height,
                    rgba,
                }
            })
            .map_err(|e| e.to_string());
        let _ = self.tx.send(result);
        control.stop();
        Ok(())
    }

    fn on_closed(&mut self) -> Result<(), Self::Error> {
        // The item closed before any frame (a window destroyed mid-capture). A frame that
        // already went out wins: the channel holds one and this send is simply dropped.
        let _ = self.tx.try_send(Err("the window closed".to_string()));
        Ok(())
    }
}

/// Which capture options this Windows can change. Hiding the cursor needs Windows 10 2004
/// (build 19041) and dropping the yellow border needs build 20348 or Windows 11; on older
/// builds asking for either makes the whole capture fail, so those options are left alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CaptureSupport {
    cursor: bool,
    border: bool,
}

impl CaptureSupport {
    /// Asks Windows once per capture (the questions are cheap property lookups). A question
    /// that cannot be answered counts as "not supported": the default always works.
    fn probe() -> Self {
        Self {
            cursor: GraphicsCaptureApi::is_cursor_settings_supported().unwrap_or(false),
            border: GraphicsCaptureApi::is_border_settings_supported().unwrap_or(false),
        }
    }
}

/// The cursor and border settings to ask for: the quiet ones where they exist, the defaults
/// where they do not.
fn options_for(support: CaptureSupport) -> (CursorCaptureSettings, DrawBorderSettings) {
    (
        if support.cursor {
            // The overlay's crosshair must not end up in the picture.
            CursorCaptureSettings::WithoutCursor
        } else {
            CursorCaptureSettings::Default
        },
        if support.border {
            // No yellow "being captured" frame around the game.
            DrawBorderSettings::WithoutBorder
        } else {
            DrawBorderSettings::Default
        },
    )
}

/// Captures one frame of a monitor or a window (anything `windows-capture` can take).
fn grab_one<T>(item: T) -> Result<Frame, CaptureError>
where
    T: TryInto<windows_capture::settings::GraphicsCaptureItemType> + Send + 'static,
{
    let (tx, rx) = mpsc::sync_channel(1);
    let (cursor, border) = options_for(CaptureSupport::probe());
    let settings = Settings::new(
        item,
        cursor,
        border,
        SecondaryWindowSettings::Default,
        MinimumUpdateIntervalSettings::Default,
        DirtyRegionSettings::Default,
        ColorFormat::Rgba8,
        tx,
    );
    let control = OneFrame::start_free_threaded(settings)
        .map_err(|e| CaptureError::Screen(format!("could not start the capture: {e}")))?;
    let frame = rx.recv_timeout(FIRST_FRAME_TIMEOUT);
    // `stop` joins the capture thread; it is already ending after the first frame.
    let _ = control.stop();
    match frame {
        Ok(Ok(frame)) => Ok(frame),
        Ok(Err(why)) => Err(CaptureError::Screen(why)),
        Err(_) => Err(CaptureError::Screen(
            "no picture arrived from the screen in time".to_string(),
        )),
    }
}

fn hwnd_of(handle: isize) -> HWND {
    HWND(handle as *mut c_void)
}

fn rect_from(r: RECT) -> Rect {
    Rect {
        x: r.left,
        y: r.top,
        width: (r.right - r.left).max(0) as u32,
        height: (r.bottom - r.top).max(0) as u32,
    }
}

/// The window's visible frame. `GetWindowRect` includes the invisible resize border Windows
/// 10 and 11 give most windows (about 7 px on the sides), so DWM's own bounds are preferred.
fn window_rect(hwnd: HWND) -> Option<Rect> {
    let mut bounds = RECT::default();
    // SAFETY: `bounds` is a valid RECT and the size passed is its size.
    let dwm = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut bounds as *mut RECT).cast::<c_void>(),
            size_of::<RECT>() as u32,
        )
    };
    if dwm.is_ok() {
        return Some(rect_from(bounds));
    }
    let mut fallback = RECT::default();
    // SAFETY: `fallback` is a valid RECT.
    unsafe { GetWindowRect(hwnd, &mut fallback) }
        .ok()
        .map(|()| rect_from(fallback))
}

fn is_cloaked(hwnd: HWND) -> bool {
    let mut cloaked: u32 = 0;
    // SAFETY: `cloaked` is a valid u32 and the size passed is its size.
    let ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast::<c_void>(),
            size_of::<u32>() as u32,
        )
    };
    ok.is_ok() && cloaked != 0
}

fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    // SAFETY: the buffer is valid for its length.
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

fn window_title(hwnd: HWND) -> String {
    let mut buf = [0u16; 512];
    // SAFETY: the buffer is valid for its length.
    let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

fn process_id(hwnd: HWND) -> u32 {
    let mut pid: u32 = 0;
    // SAFETY: `pid` is a valid u32.
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

fn process_name(pid: u32) -> String {
    // SAFETY: plain Win32 calls; the handle is closed before returning.
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(process);
        match ok {
            Ok(()) => process_name_from_path(&String::from_utf16_lossy(&buf[..len as usize])),
            Err(_) => String::new(),
        }
    }
}

unsafe extern "system" fn collect_window(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
    // SAFETY: `lparam` is the `Vec` that `list_windows` lent to `EnumWindows` for this call.
    let list = unsafe { &mut *(lparam.0 as *mut Vec<WindowCandidate>) };
    // SAFETY: plain Win32 queries on a handle EnumWindows just gave us.
    let (visible, minimized, ex_style) = unsafe {
        (
            IsWindowVisible(hwnd).as_bool(),
            IsIconic(hwnd).as_bool(),
            GetWindowLongPtrW(hwnd, GWL_EXSTYLE),
        )
    };
    if let Some(rect) = window_rect(hwnd) {
        list.push(WindowCandidate {
            handle: hwnd.0 as isize,
            rect,
            class_name: class_name(hwnd),
            process_id: process_id(hwnd),
            visible,
            minimized,
            cloaked: is_cloaked(hwnd),
            click_through: ex_style & (WS_EX_TRANSPARENT.0 as isize) != 0,
        });
    }
    true.into()
}

impl Screen for WindowsScreen {
    fn grab_region(&self, rect: Rect) -> Result<Frame, CaptureError> {
        let center = rect.center();
        // SAFETY: plain Win32 calls with a valid MONITORINFO.
        let (hmonitor, monitor_rect): (HMONITOR, Rect) = unsafe {
            let hmonitor = MonitorFromPoint(
                POINT {
                    x: center.x,
                    y: center.y,
                },
                MONITOR_DEFAULTTONEAREST,
            );
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !GetMonitorInfoW(hmonitor, &mut info).as_bool() {
                return Err(CaptureError::Screen(
                    "could not find the monitor under the box".to_string(),
                ));
            }
            (hmonitor, rect_from(info.rcMonitor))
        };
        // A box dragged on one monitor stays on it (the overlay covers one monitor), so the
        // part outside is only a rounding sliver; clip it.
        let inside = rect
            .intersect(&monitor_rect)
            .ok_or_else(|| CaptureError::Screen("the box is outside the monitor".to_string()))?;
        let local = inside.relative_to(&monitor_rect);

        let frame = grab_one(Monitor::from_raw_hmonitor(hmonitor.0))?;
        let cropped = crop_rgba(
            &frame.rgba,
            frame.width,
            frame.height,
            local.x.max(0) as u32,
            local.y.max(0) as u32,
            local.width,
            local.height,
        )
        .ok_or_else(|| {
            CaptureError::Screen(
                "the box does not fit the captured picture of the monitor".to_string(),
            )
        })?;
        Ok(Frame {
            width: local.width,
            height: local.height,
            rgba: cropped,
        })
    }

    fn list_windows(&self) -> Vec<WindowCandidate> {
        let mut list: Vec<WindowCandidate> = Vec::new();
        // SAFETY: `list` outlives the call, and the callback only touches it during the call.
        let _ = unsafe {
            EnumWindows(
                Some(collect_window),
                LPARAM((&mut list as *mut Vec<WindowCandidate>) as isize),
            )
        };
        list
    }

    fn describe_window(&self, handle: isize) -> WindowMeta {
        let hwnd = hwnd_of(handle);
        WindowMeta {
            title: window_title(hwnd),
            process: process_name(process_id(hwnd)),
        }
    }

    fn grab_window(&self, handle: isize) -> Result<Frame, CaptureError> {
        grab_one(Window::from_raw_hwnd(handle as *mut c_void))
    }

    fn own_process_id(&self) -> u32 {
        // SAFETY: no arguments.
        unsafe { GetCurrentProcessId() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_modern_windows_gets_no_cursor_and_no_border() {
        let support = CaptureSupport {
            cursor: true,
            border: true,
        };
        assert_eq!(
            options_for(support),
            (
                CursorCaptureSettings::WithoutCursor,
                DrawBorderSettings::WithoutBorder
            )
        );
    }

    #[test]
    fn windows_10_22h2_has_the_cursor_option_but_not_the_border_one() {
        // Build 19045: IsCursorCaptureEnabled exists, IsBorderRequired does not.
        let support = CaptureSupport {
            cursor: true,
            border: false,
        };
        assert_eq!(
            options_for(support),
            (
                CursorCaptureSettings::WithoutCursor,
                DrawBorderSettings::Default
            )
        );
    }

    #[test]
    fn an_old_windows_gets_the_defaults_for_both() {
        let support = CaptureSupport {
            cursor: false,
            border: false,
        };
        assert_eq!(
            options_for(support),
            (CursorCaptureSettings::Default, DrawBorderSettings::Default)
        );
    }
}
