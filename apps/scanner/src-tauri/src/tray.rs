//! The tray icon and its menu: settings, the last capture, the audio buffer switch, quit.
//!
//! The menu's words come from the string table in `@vjt/core` (the one place the Interface
//! Language lives), so a menu cannot be worded here. The settings window and the picker send
//! the words in the current language (`set_tray_labels`); until one does, English is used.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

use crate::app_windows;
use crate::state::AppState;

const ID_SETTINGS: &str = "settings";
const ID_LAST_CAPTURE: &str = "last-capture";
const ID_AUDIO: &str = "audio";
const ID_QUIT: &str = "quit";

/// The tray's words, in the Interface Language.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrayLabels {
    pub tooltip: String,
    pub settings: String,
    pub last_capture: String,
    pub pause_audio: String,
    pub resume_audio: String,
    pub quit: String,
}

impl Default for TrayLabels {
    fn default() -> Self {
        Self {
            tooltip: "Scanner".into(),
            settings: "Settings…".into(),
            last_capture: "Show the last capture".into(),
            pause_audio: "Pause the audio buffer".into(),
            resume_audio: "Resume the audio buffer".into(),
            quit: "Quit".into(),
        }
    }
}

/// The audio item's text for the buffer's state: the action it would take.
pub fn audio_label(labels: &TrayLabels, paused: bool) -> &str {
    if paused {
        &labels.resume_audio
    } else {
        &labels.pause_audio
    }
}

/// The live menu items, so their text can change with the language and the audio state.
pub struct TrayMenu {
    tray: tauri::tray::TrayIcon<Wry>,
    settings: MenuItem<Wry>,
    last_capture: MenuItem<Wry>,
    audio: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    labels: Mutex<TrayLabels>,
}

impl TrayMenu {
    pub fn apply_labels(&self, labels: TrayLabels, audio_paused: bool) {
        let _ = self.tray.set_tooltip(Some(labels.tooltip.as_str()));
        let _ = self.settings.set_text(&labels.settings);
        let _ = self.last_capture.set_text(&labels.last_capture);
        let _ = self.audio.set_text(audio_label(&labels, audio_paused));
        let _ = self.quit.set_text(&labels.quit);
        *self.labels.lock().unwrap() = labels;
    }

    pub fn refresh_audio(&self, audio_paused: bool) {
        let labels = self.labels.lock().unwrap();
        let _ = self.audio.set_text(audio_label(&labels, audio_paused));
    }
}

pub fn build(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let labels = TrayLabels::default();
    let settings = MenuItem::with_id(app, ID_SETTINGS, &labels.settings, true, None::<&str>)?;
    let last_capture = MenuItem::with_id(
        app,
        ID_LAST_CAPTURE,
        &labels.last_capture,
        true,
        None::<&str>,
    )?;
    let audio = MenuItem::with_id(app, ID_AUDIO, &labels.pause_audio, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, ID_QUIT, &labels.quit, true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &settings,
            &last_capture,
            &audio,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("scanner")
        .tooltip(&labels.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            ID_SETTINGS => app_windows::show_settings(app),
            ID_LAST_CAPTURE => app_windows::show_picker(app),
            ID_AUDIO => {
                let state = app.state::<AppState>();
                let paused = state.audio.toggle();
                if let Some(tray) = app.try_state::<TrayMenu>() {
                    tray.refresh_audio(paused);
                }
            }
            ID_QUIT => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // A left click opens the last capture; the menu is on the right button.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                app_windows::show_picker(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;

    app.manage(TrayMenu {
        tray,
        settings,
        last_capture,
        audio,
        quit,
        labels: Mutex::new(labels),
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_audio_item_names_the_action_it_would_take() {
        let labels = TrayLabels::default();
        assert_eq!(audio_label(&labels, false), "Pause the audio buffer");
        assert_eq!(audio_label(&labels, true), "Resume the audio buffer");
    }

    #[test]
    fn labels_deserialise_from_the_frontends_camel_case() {
        let json = r#"{"tooltip":"t","settings":"s","lastCapture":"l","pauseAudio":"p","resumeAudio":"r","quit":"q"}"#;
        let labels: TrayLabels = serde_json::from_str(json).unwrap();
        assert_eq!(labels.last_capture, "l");
        assert_eq!(labels.resume_audio, "r");
    }
}
