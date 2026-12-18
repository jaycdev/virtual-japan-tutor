//! The Scanner's three windows. They all load the same front end (`index.html`) and pick
//! their screen from the `view` query: `overlay`, `picker` or `settings`.
//!
//! The overlay is made at startup and kept hidden, so the hotkey is answered at once. The
//! picker and the settings window are made the first time they are needed and then kept,
//! hidden when closed, so a tray app that is rarely opened does not hold three web views.

use tauri::{
    AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

pub const OVERLAY: &str = "overlay";
pub const PICKER: &str = "picker";
pub const SETTINGS: &str = "settings";

fn view_url(view: &str) -> WebviewUrl {
    WebviewUrl::App(format!("index.html?view={view}").into())
}

/// Closing a window of a tray app hides it. Only "Quit" in the tray ends the app.
fn hide_on_close<R: Runtime>(window: &WebviewWindow<R>) {
    let w = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = w.hide();
        }
    });
}

pub fn create_overlay<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    let window = WebviewWindowBuilder::new(app, OVERLAY, view_url(OVERLAY))
        .title("Scanner")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .visible(false)
        .focused(false)
        .build()?;
    hide_on_close(&window);
    Ok(window)
}

fn get_or_create<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    build: impl FnOnce() -> tauri::Result<WebviewWindow<R>>,
) -> tauri::Result<WebviewWindow<R>> {
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let window = build()?;
    hide_on_close(&window);
    Ok(window)
}

pub fn picker<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    get_or_create(app, PICKER, || {
        WebviewWindowBuilder::new(app, PICKER, view_url(PICKER))
            .title("Scanner")
            .inner_size(760.0, 820.0)
            .min_inner_size(480.0, 480.0)
            .center()
            .always_on_top(true)
            .visible(false)
            .build()
    })
}

pub fn settings<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    get_or_create(app, SETTINGS, || {
        WebviewWindowBuilder::new(app, SETTINGS, view_url(SETTINGS))
            .title("Scanner")
            .inner_size(600.0, 780.0)
            .min_inner_size(440.0, 480.0)
            .center()
            .visible(false)
            .build()
    })
}

/// Brings a window to the front, un-minimising it if need be.
pub fn raise<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

// A window is made on the main thread: building one from another thread can deadlock on
// Windows, and the hotkey and capture code runs on other threads.
pub fn show_picker<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(window) = picker(&handle) {
            raise(&window);
        }
    });
}

pub fn show_settings<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(window) = settings(&handle) {
            raise(&window);
        }
    });
}

/// Hides the picker and the settings window, so neither is in the way of what is captured.
pub fn hide_for_capture<R: Runtime>(app: &AppHandle<R>) {
    for label in [PICKER, SETTINGS] {
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.hide();
        }
    }
}
