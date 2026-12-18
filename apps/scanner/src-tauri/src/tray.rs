//! The tray icon and its menu: settings, the last capture, the audio buffer switch, quit.
//!
//! The menu's words come from the string table in `@vjt/core` (the one place the Interface
//! Language lives), so a menu cannot be worded here. The settings window and the picker send
//! the words in the current language (`set_tray_labels`); until one does, English is used.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

use crate::app_windows;
use crate::audio::AudioStatus;
use crate::commands;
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
    /// The tooltip while the audio buffer is paused, and while it has no device.
    pub tooltip_paused: String,
    pub tooltip_no_device: String,
    pub settings: String,
    pub last_capture: String,
    pub pause_audio: String,
    pub resume_audio: String,
    pub quit: String,
}

impl Default for TrayLabels {
    fn default() -> Self {
        Self {
            tooltip: "Scanner: recording audio".into(),
            tooltip_paused: "Scanner: audio paused".into(),
            tooltip_no_device: "Scanner: no audio device".into(),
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

/// The tooltip for the buffer's state.
pub fn tooltip_for(labels: &TrayLabels, status: AudioStatus) -> &str {
    match status {
        AudioStatus::Recording => &labels.tooltip,
        AudioStatus::Paused => &labels.tooltip_paused,
        AudioStatus::NoDevice => &labels.tooltip_no_device,
    }
}

/// The icon with a small dot in its corner for the buffer's state: red while recording, grey
/// while paused, amber with no device. `rgba` is the plain icon.
pub fn badged_icon(rgba: &[u8], width: u32, height: u32, status: AudioStatus) -> Vec<u8> {
    let dot_colour = match status {
        AudioStatus::Recording => [220.0, 38.0, 38.0],
        AudioStatus::Paused => [128.0, 128.0, 128.0],
        AudioStatus::NoDevice => [217.0, 119.0, 6.0],
    };
    let mut out = rgba.to_vec();
    let radius = width.min(height) as f32 * 0.2;
    let (cx, cy) = (width as f32 - radius - 1.0, height as f32 - radius - 1.0);
    for y in 0..height {
        for x in 0..width {
            let distance = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            // A white rim around the dot keeps it visible on a dark or a light taskbar.
            let rim = (radius + 1.5 - distance + 0.5).clamp(0.0, 1.0);
            let dot = (radius - distance + 0.5).clamp(0.0, 1.0);
            if rim == 0.0 {
                continue;
            }
            let at = ((y * width + x) * 4) as usize;
            let pixel = &mut out[at..at + 4];
            let mut colour = [
                f32::from(pixel[0]),
                f32::from(pixel[1]),
                f32::from(pixel[2]),
            ];
            let mut alpha = f32::from(pixel[3]) / 255.0;
            // The rim over the icon, then the dot over that.
            for (layer, amount) in [([255.0, 255.0, 255.0], rim), (dot_colour, dot)] {
                let result = amount + alpha * (1.0 - amount);
                for (c, t) in colour.iter_mut().zip(layer) {
                    *c = (t * amount + *c * alpha * (1.0 - amount)) / result;
                }
                alpha = result;
            }
            pixel[0] = colour[0].round() as u8;
            pixel[1] = colour[1].round() as u8;
            pixel[2] = colour[2].round() as u8;
            pixel[3] = (alpha * 255.0).round() as u8;
        }
    }
    out
}

/// The live menu items, so their text can change with the language and the audio state.
pub struct TrayMenu {
    tray: tauri::tray::TrayIcon<Wry>,
    settings: MenuItem<Wry>,
    last_capture: MenuItem<Wry>,
    audio: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    labels: Mutex<TrayLabels>,
    /// The icon without a badge, to draw the state's dot on.
    plain_icon: Option<Image<'static>>,
}

impl TrayMenu {
    pub fn apply_labels(&self, labels: TrayLabels, status: AudioStatus) {
        let _ = self.tray.set_tooltip(Some(tooltip_for(&labels, status)));
        let _ = self.settings.set_text(&labels.settings);
        let _ = self.last_capture.set_text(&labels.last_capture);
        let _ = self
            .audio
            .set_text(audio_label(&labels, status == AudioStatus::Paused));
        let _ = self.quit.set_text(&labels.quit);
        *self.labels.lock().unwrap() = labels;
    }

    /// Shows the buffer's state: the menu item's action, the tooltip, and the icon's dot.
    pub fn refresh_audio(&self, status: AudioStatus) {
        let labels = self.labels.lock().unwrap();
        let _ = self
            .audio
            .set_text(audio_label(&labels, status == AudioStatus::Paused));
        let _ = self.tray.set_tooltip(Some(tooltip_for(&labels, status)));
        if let Some(plain) = &self.plain_icon {
            let rgba = badged_icon(plain.rgba(), plain.width(), plain.height(), status);
            let _ = self
                .tray
                .set_icon(Some(Image::new_owned(rgba, plain.width(), plain.height())));
        }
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
                app.state::<AppState>().audio.toggle();
                commands::publish_audio_state(app);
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
    let plain_icon = app
        .default_window_icon()
        .map(|icon| icon.clone().to_owned());
    if let Some(icon) = &plain_icon {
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
        plain_icon,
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
        let json = r#"{"tooltip":"t","tooltipPaused":"tp","tooltipNoDevice":"tn","settings":"s","lastCapture":"l","pauseAudio":"p","resumeAudio":"r","quit":"q"}"#;
        let labels: TrayLabels = serde_json::from_str(json).unwrap();
        assert_eq!(labels.last_capture, "l");
        assert_eq!(labels.resume_audio, "r");
        assert_eq!(labels.tooltip_paused, "tp");
    }

    #[test]
    fn the_tooltip_says_the_buffers_state() {
        let labels = TrayLabels::default();
        assert_eq!(tooltip_for(&labels, AudioStatus::Recording), labels.tooltip);
        assert_eq!(
            tooltip_for(&labels, AudioStatus::Paused),
            labels.tooltip_paused
        );
        assert_eq!(
            tooltip_for(&labels, AudioStatus::NoDevice),
            labels.tooltip_no_device
        );
    }

    fn plain(width: u32, height: u32) -> Vec<u8> {
        // An opaque blue-grey square.
        [40, 60, 90, 255].repeat((width * height) as usize)
    }

    fn pixel(rgba: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let at = ((y * width + x) * 4) as usize;
        [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]]
    }

    #[test]
    fn the_badge_puts_a_coloured_dot_in_the_corner_and_leaves_the_rest() {
        let base = plain(32, 32);
        for (status, colour) in [
            (AudioStatus::Recording, [220, 38, 38]),
            (AudioStatus::Paused, [128, 128, 128]),
            (AudioStatus::NoDevice, [217, 119, 6]),
        ] {
            let badged = badged_icon(&base, 32, 32, status);
            let corner = pixel(&badged, 32, 32 - 8, 32 - 8);
            assert_eq!(&corner[..3], &colour, "{status:?}");
            assert_eq!(corner[3], 255);
            assert_eq!(pixel(&badged, 32, 2, 2), [40, 60, 90, 255]);
            assert_eq!(badged.len(), base.len());
        }
    }

    #[test]
    fn the_badge_keeps_a_transparent_icons_corner_visible() {
        let base = vec![0; 32 * 32 * 4];
        let badged = badged_icon(&base, 32, 32, AudioStatus::Recording);
        assert_eq!(pixel(&badged, 32, 32 - 8, 32 - 8)[3], 255);
        assert_eq!(pixel(&badged, 32, 2, 2)[3], 0);
    }
}
