//! Which top-level window a box was drawn over.
//!
//! The Windows layer lists every top-level window top to bottom (z-order) as
//! [`WindowCandidate`]s; this module decides which one the Snapshot is taken of. It is pure so
//! the rules can be tested without a desktop.

use crate::geometry::{Point, Rect};

/// One top-level window as the Windows layer sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowCandidate {
    /// The window handle (an `HWND`), kept as an integer so this module has no Windows types.
    pub handle: isize,
    /// The visible frame, in physical virtual-desktop pixels.
    pub rect: Rect,
    pub class_name: String,
    pub process_id: u32,
    pub visible: bool,
    pub minimized: bool,
    /// DWM "cloaked": on another virtual desktop, or a suspended UWP app. Still "visible".
    pub cloaked: bool,
    /// `WS_EX_TRANSPARENT`: mouse clicks pass through it. Overlays from other tools (a
    /// game launcher, a recorder) are drawn this way over the whole screen, and are not
    /// what the Learner is reading.
    pub click_through: bool,
}

/// Window classes that are the desktop or the shell, not something the Learner is reading.
const SHELL_CLASSES: &[&str] = &[
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "NotifyIconOverflowWindow",
    "XamlExplorerHostIslandWindow",
];

/// Whether a window can be the subject of a Snapshot at all.
pub fn is_capturable(w: &WindowCandidate, own_process_id: u32) -> bool {
    w.visible
        && !w.minimized
        && !w.cloaked
        && !w.click_through
        && !w.rect.is_empty()
        && w.process_id != own_process_id
        && !SHELL_CLASSES.contains(&w.class_name.as_str())
}

/// The topmost capturable window that covers `point`. `windows` is ordered top to bottom, as
/// `EnumWindows` gives it. The Scanner's own windows are skipped so the picker and the
/// overlay never become the Snapshot of themselves.
pub fn window_at(
    point: Point,
    windows: &[WindowCandidate],
    own_process_id: u32,
) -> Option<&WindowCandidate> {
    windows
        .iter()
        .find(|w| is_capturable(w, own_process_id) && w.rect.contains(point))
}

/// The process name for a Source default: the file name of the executable without ".exe".
pub fn process_name_from_path(path: &str) -> String {
    let file = path.rsplit(['\\', '/']).next().unwrap_or(path);
    match file.rsplit_once('.') {
        Some((stem, ext)) if ext.eq_ignore_ascii_case("exe") && !stem.is_empty() => {
            stem.to_string()
        }
        _ => file.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: u32 = 4242;

    fn win(handle: isize, rect: Rect) -> WindowCandidate {
        WindowCandidate {
            handle,
            rect,
            class_name: "GameWindow".into(),
            process_id: 100 + handle as u32,
            visible: true,
            minimized: false,
            cloaked: false,
            click_through: false,
        }
    }

    #[test]
    fn the_topmost_window_under_the_point_wins() {
        let windows = [
            win(1, Rect::new(100, 100, 200, 200)),
            win(2, Rect::new(0, 0, 1920, 1080)),
        ];
        assert_eq!(
            window_at(Point { x: 150, y: 150 }, &windows, OWN)
                .unwrap()
                .handle,
            1
        );
        assert_eq!(
            window_at(Point { x: 500, y: 500 }, &windows, OWN)
                .unwrap()
                .handle,
            2
        );
    }

    #[test]
    fn a_point_over_no_window_has_no_window() {
        let windows = [win(1, Rect::new(0, 0, 100, 100))];
        assert!(window_at(Point { x: 100, y: 100 }, &windows, OWN).is_none());
    }

    #[test]
    fn invisible_minimized_cloaked_click_through_and_empty_windows_are_skipped() {
        let mut hidden = win(1, Rect::new(0, 0, 500, 500));
        hidden.visible = false;
        let mut minimized = win(2, Rect::new(0, 0, 500, 500));
        minimized.minimized = true;
        let mut cloaked = win(3, Rect::new(0, 0, 500, 500));
        cloaked.cloaked = true;
        let mut passthrough = win(6, Rect::new(0, 0, 500, 500));
        passthrough.click_through = true;
        let empty = win(4, Rect::new(0, 0, 0, 0));
        let game = win(5, Rect::new(0, 0, 500, 500));
        let windows = [hidden, minimized, cloaked, passthrough, empty, game];
        assert_eq!(
            window_at(Point { x: 10, y: 10 }, &windows, OWN)
                .unwrap()
                .handle,
            5
        );
    }

    #[test]
    fn the_scanners_own_windows_are_never_the_snapshot() {
        let mut overlay = win(1, Rect::new(0, 0, 1920, 1080));
        overlay.process_id = OWN;
        let game = win(2, Rect::new(0, 0, 1920, 1080));
        let windows = [overlay, game];
        assert_eq!(
            window_at(Point { x: 10, y: 10 }, &windows, OWN)
                .unwrap()
                .handle,
            2
        );
    }

    #[test]
    fn the_desktop_and_taskbar_are_not_windows_to_capture() {
        let mut desktop = win(1, Rect::new(0, 0, 1920, 1080));
        desktop.class_name = "Progman".into();
        let mut worker = win(2, Rect::new(0, 0, 1920, 1080));
        worker.class_name = "WorkerW".into();
        let mut taskbar = win(3, Rect::new(0, 1040, 1920, 40));
        taskbar.class_name = "Shell_TrayWnd".into();
        let windows = [taskbar, worker, desktop];
        assert!(window_at(Point { x: 10, y: 1050 }, &windows, OWN).is_none());
    }

    #[test]
    fn windows_on_a_monitor_with_a_negative_origin_are_found() {
        let windows = [win(1, Rect::new(-1920, -100, 1920, 1080))];
        assert_eq!(
            window_at(Point { x: -960, y: 400 }, &windows, OWN)
                .unwrap()
                .handle,
            1
        );
    }

    #[test]
    fn process_names_drop_the_directory_and_exe() {
        assert_eq!(process_name_from_path(r"C:\Games\Persona 5\P5R.exe"), "P5R");
        assert_eq!(
            process_name_from_path(r"C:\Windows\explorer.EXE"),
            "explorer"
        );
        assert_eq!(process_name_from_path("/usr/bin/mpv"), "mpv");
        assert_eq!(process_name_from_path("game.v2.exe"), "game.v2");
        assert_eq!(process_name_from_path("noext"), "noext");
        assert_eq!(process_name_from_path(".exe"), ".exe");
        assert_eq!(process_name_from_path(""), "");
    }
}
