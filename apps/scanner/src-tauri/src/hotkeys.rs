//! Registering the two global hotkeys with Windows, and saying clearly when one will not take.

use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::settings::Hotkeys;
use crate::state::{AppState, HotkeyStatus};

/// Registers both hotkeys, replacing whatever was registered before.
///
/// A hotkey Windows refuses (another program already holds it) is reported in the status,
/// not fatal: the other hotkey still works, and the settings window explains which one failed.
pub fn register_all<R: Runtime>(app: &AppHandle<R>, hotkeys: &Hotkeys) -> HotkeyStatus {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();

    let select = shortcuts.on_shortcut(hotkeys.select_box.as_str(), |app, _, event| {
        if event.state() == ShortcutState::Pressed {
            crate::overlay::open(app);
        }
    });
    let repeat = shortcuts.on_shortcut(hotkeys.repeat_box.as_str(), |app, _, event| {
        if event.state() == ShortcutState::Pressed {
            crate::flow::repeat_last(app);
        }
    });

    let status = HotkeyStatus {
        select_box: select.err().map(|e| e.to_string()),
        repeat_box: repeat.err().map(|e| e.to_string()),
    };
    if let Some(state) = app.try_state::<AppState>() {
        *state.hotkey_status.lock().unwrap() = status.clone();
        *state.registered_hotkeys.lock().unwrap() = Some(hotkeys.clone());
    }
    status
}

/// Registers `Esc` for the time the overlay is up, so the box can be cancelled even when
/// Windows did not give the overlay the keyboard focus (a game that keeps it).
pub fn register_escape<R: Runtime>(app: &AppHandle<R>) {
    let _ = app
        .global_shortcut()
        .on_shortcut("Escape", |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                crate::overlay::cancel(app);
            }
        });
}

pub fn unregister_escape<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.global_shortcut().unregister("Escape");
}
