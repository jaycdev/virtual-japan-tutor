//! One capture from start to picker: hide what is in the way, capture, store, announce.

use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::app_windows;
use crate::capture::{self, WindowsScreen};
use crate::geometry::Rect;
use crate::state::{AppState, StoredCapture};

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
    if state.capturing.swap(true, Ordering::SeqCst) {
        return;
    }
    *state.last_box.lock().unwrap() = Some(rect);
    // The sound is frozen now, at the capture, so what plays while the picture is taken and
    // the picker is open cannot replace the line the Learner just heard.
    let frozen = state.audio.freeze();
    app_windows::hide_for_capture(app);

    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(SETTLE);
        let result = capture::run(&WindowsScreen::new(), rect);
        let state = app.state::<AppState>();
        match result {
            Ok(data) => {
                let id = state.next_capture_id();
                let stored = StoredCapture::new(id, now_ms(), data, frozen);
                let info = stored.info.clone();
                *state.last_capture.lock().unwrap() = Some(stored);
                *state.last_failure.lock().unwrap() = None;
                state.capturing.store(false, Ordering::SeqCst);
                let _ = app.emit(EVENT_CAPTURE_READY, info);
                app_windows::show_picker(&app);
            }
            Err(e) => {
                state.capturing.store(false, Ordering::SeqCst);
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
