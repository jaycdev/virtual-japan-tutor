//! The Windows Scanner (issue #152, ADR 0020): a tray app that captures a sentence off the
//! screen and its window, and (in later steps) the sound, and mines it into the server.
//!
//! This part has the app shell, the settings, the hotkeys, the box overlay, the capture and
//! the OCR call. The webview windows are in `apps/scanner/src`; this side does only what has
//! to happen on the Learner's PC.

mod app_windows;
mod audio;
mod capture;
mod commands;
mod encode;
mod flow;
mod geometry;
mod hotkey;
mod hotkeys;
mod http;
mod overlay;
mod pick;
mod secrets;
mod settings;
mod state;
mod tray;

use tauri::{Manager, RunEvent};

use crate::secrets::{KeyringStore, TokenCache};
use crate::settings::SettingsFile;
use crate::state::AppState;

pub fn run() {
    let app = tauri::Builder::default()
        // Two Scanners would fight over the hotkeys: a second launch opens the first one's
        // settings instead. Must be the first plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            app_windows::show_settings(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::api_request,
            commands::get_capture_view,
            commands::get_capture_image,
            commands::overlay_commit,
            commands::overlay_cancel,
            commands::open_settings,
            commands::hide_window,
            commands::set_tray_labels,
            commands::get_audio_state,
            commands::set_audio_paused,
        ])
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let state = AppState::new(
                SettingsFile::new(&config_dir),
                TokenCache::new(Box::new(KeyringStore)),
            );
            let hotkeys = state.settings.lock().unwrap().hotkeys.clone();
            let first_run = !state.settings.lock().unwrap().has_server() || !state.token.has();
            app.manage(state);

            tray::build(app.handle())?;
            app_windows::create_overlay(app.handle())?;
            let status = hotkeys::register_all(app.handle(), &hotkeys);

            // Open the settings window when there is something to set up or fix.
            if first_run || !status.all_registered() {
                app_windows::show_settings(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Scanner");

    app.run(|_app, event| {
        // A tray app keeps running with no window showing; only "Quit" in the tray ends it.
        if let RunEvent::ExitRequested { api, code, .. } = event
            && code.is_none()
        {
            api.prevent_exit();
        }
    });
}
