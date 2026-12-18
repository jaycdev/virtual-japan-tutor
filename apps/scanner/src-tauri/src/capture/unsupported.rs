//! The Scanner captures with Windows APIs. On any other system the app still compiles (so
//! `cargo check` works anywhere), and every capture says it is unsupported.

use super::{CaptureError, Frame, Screen, WindowMeta};
use crate::geometry::Rect;
use crate::pick::WindowCandidate;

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

fn unsupported() -> CaptureError {
    CaptureError::Screen("the Scanner can only capture the screen on Windows".into())
}

impl Screen for WindowsScreen {
    fn grab_region(&self, _: Rect) -> Result<Frame, CaptureError> {
        Err(unsupported())
    }
    fn list_windows(&self) -> Vec<WindowCandidate> {
        Vec::new()
    }
    fn describe_window(&self, _: isize) -> WindowMeta {
        WindowMeta {
            title: String::new(),
            process: String::new(),
        }
    }
    fn grab_window(&self, _: isize) -> Result<Frame, CaptureError> {
        Err(unsupported())
    }
    fn own_process_id(&self) -> u32 {
        std::process::id()
    }
}
