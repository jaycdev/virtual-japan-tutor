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
        *state.registered_hotkeys.lock().unwrap() = registered_pair(&status, hotkeys);
        *state.requested_hotkeys.lock().unwrap() = Some(hotkeys.clone());
    }
    status
}

/// The pair to record as registered: only one Windows took in full. A pair it refused is
/// recorded as nothing, so it is tried again the next time it is saved.
fn registered_pair(status: &HotkeyStatus, hotkeys: &Hotkeys) -> Option<Hotkeys> {
    status.all_registered().then(|| hotkeys.clone())
}

/// Whether saving `wanted` has to register it: unless that very pair is registered already.
pub fn needs_registering(registered: Option<&Hotkeys>, wanted: &Hotkeys) -> bool {
    registered != Some(wanted)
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

#[cfg(test)]
mod tests {
    use super::*;

    fn pair(select: &str, repeat: &str) -> Hotkeys {
        Hotkeys {
            select_box: select.into(),
            repeat_box: repeat.into(),
        }
    }

    fn refused(select: bool, repeat: bool) -> HotkeyStatus {
        HotkeyStatus {
            select_box: select.then(|| "already registered".to_string()),
            repeat_box: repeat.then(|| "already registered".to_string()),
        }
    }

    #[test]
    fn a_pair_windows_took_is_recorded() {
        let wanted = pair("Ctrl+Alt+S", "Ctrl+Alt+D");
        assert_eq!(
            registered_pair(&refused(false, false), &wanted),
            Some(wanted)
        );
    }

    #[test]
    fn a_pair_windows_refused_is_not_recorded() {
        let wanted = pair("Ctrl+Alt+S", "Ctrl+Alt+D");
        assert_eq!(registered_pair(&refused(true, false), &wanted), None);
        assert_eq!(registered_pair(&refused(false, true), &wanted), None);
        assert_eq!(registered_pair(&refused(true, true), &wanted), None);
    }

    #[test]
    fn saving_the_same_keys_again_retries_a_refused_pair() {
        let wanted = pair("Ctrl+Alt+S", "Ctrl+Alt+D");
        let recorded = registered_pair(&refused(true, false), &wanted);
        assert!(needs_registering(recorded.as_ref(), &wanted));
    }

    #[test]
    fn a_registered_pair_is_left_alone_and_a_new_one_is_not() {
        let wanted = pair("Ctrl+Alt+S", "Ctrl+Alt+D");
        assert!(!needs_registering(Some(&wanted), &wanted));
        assert!(needs_registering(
            Some(&wanted),
            &pair("Ctrl+Alt+Q", "Ctrl+Alt+D")
        ));
        assert!(needs_registering(None, &wanted));
    }
}
