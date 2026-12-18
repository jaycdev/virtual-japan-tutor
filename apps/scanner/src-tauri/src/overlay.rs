//! The box-drawing overlay: a borderless, transparent, topmost window laid over the monitor
//! under the cursor. The webview draws the dim and the box (`src/overlay/`); this side opens
//! and closes it and turns the finished box into physical pixels.

use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewWindow};

use crate::app_windows::{self, OVERLAY};
use crate::flow;
use crate::geometry::{CssBox, CssSize, MonitorInfo, Point, Rect, css_box_to_physical, monitor_at};
use crate::hotkeys;
use crate::state::AppState;

pub const EVENT_OVERLAY_OPEN: &str = "overlay-open";

fn monitor_infos<R: Runtime>(app: &AppHandle<R>) -> Vec<MonitorInfo> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| MonitorInfo {
            bounds: Rect::new(
                m.position().x,
                m.position().y,
                m.size().width,
                m.size().height,
            ),
            scale_factor: m.scale_factor(),
        })
        .collect()
}

/// The monitor under the mouse, or the primary one when the cursor cannot be read.
fn monitor_under_cursor<R: Runtime>(app: &AppHandle<R>) -> Option<MonitorInfo> {
    let monitors = monitor_infos(app);
    if let Ok(cursor) = app.cursor_position() {
        let point = Point {
            x: cursor.x.round() as i32,
            y: cursor.y.round() as i32,
        };
        if let Some(i) = monitor_at(point, &monitors) {
            return monitors.get(i).copied();
        }
    }
    let primary = app.primary_monitor().ok().flatten()?;
    Some(MonitorInfo {
        bounds: Rect::new(
            primary.position().x,
            primary.position().y,
            primary.size().width,
            primary.size().height,
        ),
        scale_factor: primary.scale_factor(),
    })
}

/// Lays the overlay exactly over `bounds`.
///
/// Moving a window to a monitor with another scale makes Windows resize it to keep its
/// logical size, so the size is set after the move, and the position once more after that.
fn cover<R: Runtime>(window: &WebviewWindow<R>, bounds: Rect) {
    let position = PhysicalPosition::new(bounds.x, bounds.y);
    let size = PhysicalSize::new(bounds.width, bounds.height);
    let _ = window.set_position(position);
    let _ = window.set_size(size);
    let _ = window.set_position(position);
}

/// The `Ctrl+Alt+S` hotkey: dim the monitor under the cursor and wait for a box.
pub fn open<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if state.capturing.load(Ordering::SeqCst) || state.overlay_open.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(monitor) = monitor_under_cursor(app) else {
        state.overlay_open.store(false, Ordering::SeqCst);
        return;
    };
    let Some(window) = app.get_webview_window(OVERLAY) else {
        state.overlay_open.store(false, Ordering::SeqCst);
        return;
    };
    app_windows::hide_for_capture(app);
    cover(&window, monitor.bounds);
    let _ = window.set_always_on_top(true);
    let _ = window.show();
    let _ = window.set_focus();
    hotkeys::register_escape(app);
    let _ = app.emit_to(OVERLAY, EVENT_OVERLAY_OPEN, ());
}

fn close<R: Runtime>(app: &AppHandle<R>) {
    hotkeys::unregister_escape(app);
    if let Some(window) = app.get_webview_window(OVERLAY) {
        let _ = window.hide();
    }
    if let Some(state) = app.try_state::<AppState>() {
        state.overlay_open.store(false, Ordering::SeqCst);
    }
}

/// Esc, a right click, or a box too small to mean anything.
pub fn cancel<R: Runtime>(app: &AppHandle<R>) {
    close(app);
}

/// The Learner let go of the mouse: hide the overlay and capture what was inside the box.
pub fn commit<R: Runtime>(app: &AppHandle<R>, css_box: CssBox, viewport: CssSize) {
    let Some(window) = app.get_webview_window(OVERLAY) else {
        return;
    };
    // Where the drawing area really is on the desktop right now: the webview's client area.
    let overlay = match (window.inner_position(), window.inner_size()) {
        (Ok(position), Ok(size)) => Rect::new(position.x, position.y, size.width, size.height),
        _ => {
            close(app);
            return;
        }
    };
    close(app);
    if let Some(rect) = css_box_to_physical(css_box, viewport, overlay) {
        flow::capture_box(app, rect);
    }
}
