//! One capture from start to picker: hide what is in the way, capture, store, announce.

use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::app_windows;
use crate::capture::{self, WindowsScreen};
use crate::geometry::Rect;
use crate::state::{AppState, BusyGuard, StoredCapture};

pub const EVENT_CAPTURE_READY: &str = "capture-ready";
pub const EVENT_CAPTURE_FAILED: &str = "capture-failed";

/// How long Windows needs to stop drawing a window we just hid, before the screen is read.
/// The compositor takes a frame or two (about 16 ms each); this leaves room for a slow one.
const SETTLE: Duration = Duration::from_millis(120);

/// Why a capture produced nothing. The picker words these in the Interface Language.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureFailure {
    /// `noLastBox` (the repeat hotkey before any box) or `captureFailed`.
    pub code: &'static str,
    /// The technical reason, shown small under the explanation.
    pub detail: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What to do with a request to capture, given what is going on right now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Admission {
    /// A capture is already running: the request is dropped.
    Busy,
    /// Go ahead; `close_overlay` first when the box overlay is still up (the repeat hotkey
    /// pressed while the Learner was drawing), so it is neither in the picture nor left
    /// behind with its Esc shortcut.
    Go { close_overlay: bool },
}

fn admit(capturing: bool, overlay_open: bool) -> Admission {
    if capturing {
        Admission::Busy
    } else {
        Admission::Go {
            close_overlay: overlay_open,
        }
    }
}

/// The repeat hotkey: captures the last box again, with no overlay.
pub fn repeat_last<R: Runtime>(app: &AppHandle<R>) {
    let last = app
        .try_state::<AppState>()
        .and_then(|state| *state.last_box.lock().unwrap());
    match last {
        Some(rect) => capture_box(app, rect),
        None => fail(
            app,
            CaptureFailure {
                code: "noLastBox",
                detail: String::new(),
            },
        ),
    }
}

/// Captures `rect` in the background and shows the picker when it is done.
pub fn capture_box<R: Runtime>(app: &AppHandle<R>, rect: Rect) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    // One capture at a time: a second press while one is running is dropped.
    let Admission::Go { close_overlay } = admit(
        state.capturing.load(Ordering::SeqCst),
        state.overlay_open.load(Ordering::SeqCst),
    ) else {
        return;
    };
    let Some(busy) = BusyGuard::acquire(&state.capturing) else {
        return;
    };
    if close_overlay {
        crate::overlay::cancel(app);
    }
    *state.last_box.lock().unwrap() = Some(rect);
    // The sound is frozen now, at the capture, so what plays while the picture is taken and
    // the picker is open cannot replace the line the Learner just heard.
    let frozen = state.audio.freeze();
    app_windows::hide_for_capture(app);

    let app = app.clone();
    std::thread::spawn(move || {
        // However this thread ends, even by a panic, the guard lets the next capture in.
        let busy = busy;
        std::thread::sleep(SETTLE);
        let result = std::panic::catch_unwind(|| capture::run(&WindowsScreen::new(), rect))
            .unwrap_or_else(|_| {
                Err(capture::CaptureError::Screen(
                    "the capture stopped unexpectedly".to_string(),
                ))
            });
        let state = app.state::<AppState>();
        match result {
            Ok(data) => {
                let id = state.next_capture_id();
                let stored = StoredCapture::new(id, now_ms(), data, frozen);
                let info = stored.info.clone();
                *state.last_capture.lock().unwrap() = Some(stored);
                *state.last_failure.lock().unwrap() = None;
                drop(busy);
                let _ = app.emit(EVENT_CAPTURE_READY, info);
                app_windows::show_picker(&app);
            }
            Err(e) => {
                drop(busy);
                fail(
                    &app,
                    CaptureFailure {
                        code: "captureFailed",
                        detail: e.to_string(),
                    },
                );
            }
        }
    });
}

/// Records a failure, tells the picker, and shows it.
pub fn fail<R: Runtime>(app: &AppHandle<R>, failure: CaptureFailure) {
    if let Some(state) = app.try_state::<AppState>() {
        *state.last_capture.lock().unwrap() = None;
        *state.last_failure.lock().unwrap() = Some(failure.clone());
    }
    let _ = app.emit(EVENT_CAPTURE_FAILED, failure);
    app_windows::show_picker(app);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn a_capture_is_dropped_while_another_runs() {
        assert_eq!(admit(true, false), Admission::Busy);
        assert_eq!(admit(true, true), Admission::Busy);
    }

    #[test]
    fn an_idle_scanner_captures() {
        assert_eq!(
            admit(false, false),
            Admission::Go {
                close_overlay: false
            }
        );
    }

    #[test]
    fn a_repeat_pressed_over_the_overlay_closes_it_first() {
        assert_eq!(
            admit(false, true),
            Admission::Go {
                close_overlay: true
            }
        );
    }

    #[test]
    fn only_one_guard_at_a_time_and_dropping_it_lets_the_next_in() {
        let flag = Arc::new(AtomicBool::new(false));
        let first = BusyGuard::acquire(&flag).expect("free");
        assert!(BusyGuard::acquire(&flag).is_none());
        drop(first);
        assert!(!flag.load(Ordering::SeqCst));
        assert!(BusyGuard::acquire(&flag).is_some());
    }

    #[test]
    fn a_panicking_capture_still_lets_go() {
        let flag = Arc::new(AtomicBool::new(false));
        let guard = BusyGuard::acquire(&flag).expect("free");
        let thread = std::thread::spawn(move || {
            let _busy = guard;
            panic!("the capture blew up");
        });
        assert!(thread.join().is_err());
        assert!(!flag.load(Ordering::SeqCst), "the flag was left set");
        assert!(BusyGuard::acquire(&flag).is_some());
    }
}
