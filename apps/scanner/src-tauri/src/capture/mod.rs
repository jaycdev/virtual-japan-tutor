//! Capturing a box and its window.
//!
//! One capture is: the pixels of the box the Learner drew, as a PNG for OCR; and the
//! Snapshot, the whole top-level window under the box's centre as a WebP. [`run`] is that
//! pipeline over a [`Screen`], the seam to the operating system, so the fallbacks are tested
//! with a fake screen and the real one (`win.rs`) only has to grab pixels.
//!
//! Fallbacks, in order: the window cannot be captured (an exclusive-fullscreen game, a
//! protected window, a window that never produces a frame) so the Snapshot is the box region,
//! and the picker says so; there is no window under the box so the same.

use serde::Serialize;

use crate::encode::{self, EncodeError};
use crate::geometry::Rect;
use crate::pick::WindowCandidate;

#[cfg(windows)]
mod win;
#[cfg(windows)]
pub use win::WindowsScreen;

#[cfg(not(windows))]
mod unsupported;
#[cfg(not(windows))]
pub use unsupported::WindowsScreen;

/// RGBA pixels, row after row, four bytes each.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Debug)]
pub enum CaptureError {
    /// The screen under the box could not be captured at all.
    Screen(String),
    Encode(EncodeError),
}

impl std::fmt::Display for CaptureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CaptureError::Screen(why) => write!(f, "{why}"),
            CaptureError::Encode(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for CaptureError {}

impl From<EncodeError> for CaptureError {
    fn from(e: EncodeError) -> Self {
        CaptureError::Encode(e)
    }
}

/// What the operating system gives the pipeline.
pub trait Screen {
    /// The pixels of `rect` (physical virtual-desktop pixels), taken from whichever monitor
    /// holds it. The Scanner's own overlay must already be hidden.
    fn grab_region(&self, rect: Rect) -> Result<Frame, CaptureError>;
    /// Every top-level window, topmost first.
    fn list_windows(&self) -> Vec<WindowCandidate>;
    /// The title and process name of a window.
    fn describe_window(&self, handle: isize) -> WindowMeta;
    /// The whole window, frame and all.
    fn grab_window(&self, handle: isize) -> Result<Frame, CaptureError>;
    /// The Scanner's own process id, so its windows are never picked.
    fn own_process_id(&self) -> u32;
}

/// The window a Snapshot was taken of. The full picker uses these for the Source default and
/// for remembering a Source per program.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowMeta {
    pub title: String,
    pub process: String,
}

/// Where the Snapshot's pixels came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SnapshotSource {
    /// The whole window under the box.
    Window,
    /// The window could not be captured, so this is the box region.
    Box,
}

/// The result of one capture, with its pictures still in memory.
#[derive(Debug)]
pub struct CaptureData {
    /// The box, as a PNG, for OCR.
    pub box_png: Vec<u8>,
    pub box_width: u32,
    pub box_height: u32,
    /// The Snapshot, as a lossy WebP.
    pub snapshot_webp: Vec<u8>,
    pub snapshot_width: u32,
    pub snapshot_height: u32,
    pub snapshot_source: SnapshotSource,
    /// The window under the box, when there was one.
    pub window: Option<WindowMeta>,
}

/// Captures `rect`: the box PNG, then the Snapshot of the window under its centre.
pub fn run(screen: &dyn Screen, rect: Rect) -> Result<CaptureData, CaptureError> {
    let region = screen.grab_region(rect)?;
    let box_png = encode::encode_ocr_png(region.rgba.clone(), region.width, region.height)?;

    let windows = screen.list_windows();
    let target = crate::pick::window_at(rect.center(), &windows, screen.own_process_id());
    let window = target.map(|w| screen.describe_window(w.handle));

    let whole_window = target.and_then(|w| screen.grab_window(w.handle).ok());
    let (snapshot_frame, source) = match whole_window {
        Some(frame) if frame.width > 0 && frame.height > 0 => (frame, SnapshotSource::Window),
        _ => (region.clone(), SnapshotSource::Box),
    };
    let snapshot = encode::encode_snapshot(
        snapshot_frame.rgba,
        snapshot_frame.width,
        snapshot_frame.height,
    )?;

    Ok(CaptureData {
        box_png,
        box_width: region.width,
        box_height: region.height,
        snapshot_webp: snapshot.webp,
        snapshot_width: snapshot.width,
        snapshot_height: snapshot.height,
        snapshot_source: source,
        window,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakeScreen {
        windows: Vec<WindowCandidate>,
        window_frame: Option<Frame>,
        grabbed: RefCell<Vec<isize>>,
    }

    fn solid(width: u32, height: u32, value: u8) -> Frame {
        Frame {
            width,
            height,
            rgba: vec![value; (width * height * 4) as usize],
        }
    }

    fn game_window(handle: isize, rect: Rect) -> WindowCandidate {
        WindowCandidate {
            handle,
            rect,
            class_name: "Game".into(),
            process_id: 7,
            visible: true,
            minimized: false,
            cloaked: false,
            click_through: false,
        }
    }

    impl Screen for FakeScreen {
        fn grab_region(&self, rect: Rect) -> Result<Frame, CaptureError> {
            Ok(solid(rect.width, rect.height, 90))
        }
        fn list_windows(&self) -> Vec<WindowCandidate> {
            self.windows.clone()
        }
        fn describe_window(&self, handle: isize) -> WindowMeta {
            WindowMeta {
                title: format!("Window {handle}"),
                process: "game".into(),
            }
        }
        fn grab_window(&self, handle: isize) -> Result<Frame, CaptureError> {
            self.grabbed.borrow_mut().push(handle);
            self.window_frame
                .clone()
                .ok_or_else(|| CaptureError::Screen("no frame".into()))
        }
        fn own_process_id(&self) -> u32 {
            1
        }
    }

    #[test]
    fn the_snapshot_is_the_whole_window_under_the_boxs_centre() {
        let screen = FakeScreen {
            windows: vec![game_window(11, Rect::new(0, 0, 1920, 1080))],
            window_frame: Some(solid(1920, 1080, 30)),
            grabbed: RefCell::new(Vec::new()),
        };
        let data = run(&screen, Rect::new(100, 800, 600, 120)).unwrap();
        assert_eq!(data.snapshot_source, SnapshotSource::Window);
        assert_eq!((data.snapshot_width, data.snapshot_height), (1280, 720));
        assert_eq!((data.box_width, data.box_height), (600, 120));
        assert_eq!(&data.box_png[1..4], b"PNG");
        assert_eq!(&data.snapshot_webp[8..12], b"WEBP");
        assert_eq!(
            data.window,
            Some(WindowMeta {
                title: "Window 11".into(),
                process: "game".into()
            })
        );
        assert_eq!(*screen.grabbed.borrow(), vec![11]);
    }

    #[test]
    fn a_window_that_cannot_be_captured_falls_back_to_the_box() {
        let screen = FakeScreen {
            windows: vec![game_window(11, Rect::new(0, 0, 1920, 1080))],
            window_frame: None,
            grabbed: RefCell::new(Vec::new()),
        };
        let data = run(&screen, Rect::new(100, 800, 600, 120)).unwrap();
        assert_eq!(data.snapshot_source, SnapshotSource::Box);
        assert_eq!((data.snapshot_width, data.snapshot_height), (600, 120));
        // The window is still named, so the Source default survives the fallback.
        assert_eq!(
            data.window.as_ref().map(|w| w.title.as_str()),
            Some("Window 11")
        );
    }

    #[test]
    fn no_window_under_the_box_falls_back_to_the_box_without_a_window() {
        let screen = FakeScreen {
            windows: vec![game_window(11, Rect::new(0, 0, 100, 100))],
            window_frame: Some(solid(100, 100, 30)),
            grabbed: RefCell::new(Vec::new()),
        };
        let data = run(&screen, Rect::new(500, 500, 200, 50)).unwrap();
        assert_eq!(data.snapshot_source, SnapshotSource::Box);
        assert_eq!(data.window, None);
        assert!(screen.grabbed.borrow().is_empty());
    }

    #[test]
    fn the_window_is_chosen_by_the_boxs_centre_not_its_corner() {
        // The box starts over the small window but its centre is over the big one.
        let screen = FakeScreen {
            windows: vec![
                game_window(1, Rect::new(0, 0, 150, 150)),
                game_window(2, Rect::new(0, 0, 1920, 1080)),
            ],
            window_frame: Some(solid(64, 64, 1)),
            grabbed: RefCell::new(Vec::new()),
        };
        run(&screen, Rect::new(100, 100, 800, 200)).unwrap();
        assert_eq!(*screen.grabbed.borrow(), vec![2]);
    }

    #[test]
    fn a_failed_region_grab_fails_the_capture() {
        struct Broken;
        impl Screen for Broken {
            fn grab_region(&self, _: Rect) -> Result<Frame, CaptureError> {
                Err(CaptureError::Screen("monitor gone".into()))
            }
            fn list_windows(&self) -> Vec<WindowCandidate> {
                Vec::new()
            }
            fn describe_window(&self, _: isize) -> WindowMeta {
                unreachable!()
            }
            fn grab_window(&self, _: isize) -> Result<Frame, CaptureError> {
                unreachable!()
            }
            fn own_process_id(&self) -> u32 {
                0
            }
        }
        let err = run(&Broken, Rect::new(0, 0, 10, 10)).unwrap_err();
        assert_eq!(err.to_string(), "monitor gone");
    }
}
