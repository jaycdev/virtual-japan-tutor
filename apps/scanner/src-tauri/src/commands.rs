//! What the webviews may ask the Rust side to do. Each command is listed in `build.rs` and
//! granted per window in `capabilities/`, so a window can only call the ones it needs.

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, Wry};

use crate::app_windows;
use crate::audio::{self, AudioDevice, AudioStatus, DeviceChoice};
use crate::flow::CaptureFailure;
use crate::geometry::{CssBox, CssSize};
use crate::http::{self, ApiError, ApiRequest};
use crate::settings::{self, Settings, SettingsIssue};
use crate::state::{AppState, CaptureInfo, HotkeyStatus};
use crate::tray::{TrayLabels, TrayMenu};
use crate::{hotkeys, opener, overlay};

pub const EVENT_SETTINGS_CHANGED: &str = "settings-changed";
pub const EVENT_AUDIO_STATE: &str = "audio-state";

/// Everything the settings window and the picker need to know about the settings. The token
/// is never in it: only whether one is saved.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsView {
    pub settings: Settings,
    pub has_token: bool,
    /// Why the Credential Manager could not be read, when it could not: a token may be
    /// saved that the Scanner cannot see.
    pub token_error: Option<String>,
    pub hotkey_status: HotkeyStatus,
    /// Why the settings file could not be read, when it could not. The settings shown are
    /// then only the defaults, and saving is refused so the real file is left alone.
    pub load_error: Option<String>,
}

fn settings_view(state: &AppState) -> SettingsView {
    SettingsView {
        settings: state.settings.lock().unwrap().clone(),
        has_token: state.token.has(),
        token_error: state.token.get().err().map(|e| e.to_string()),
        hotkey_status: state.hotkey_status.lock().unwrap().clone(),
        load_error: state.settings_unreadable.lock().unwrap().clone(),
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> SettingsView {
    settings_view(&state)
}

/// What to do with the saved Device Token when saving the settings.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum TokenChange {
    Keep,
    Set(String),
    Clear,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum SaveError {
    /// Something entered is not valid; every problem is listed.
    Invalid(Vec<SettingsIssue>),
    /// Windows would not register a hotkey. Nothing was saved.
    Hotkey(HotkeyStatus),
    /// The token or the settings file could not be written.
    Storage(String),
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    settings: Settings,
    token: TokenChange,
) -> Result<SettingsView, SaveError> {
    refuse_while_unreadable(&state)?;
    // The remembered Sources and Study List choice are the picker's: whatever the settings
    // window holds of them is only as fresh as when it opened, so keep the ones saved now.
    let (new, old_server) = {
        let current = state.settings.lock().unwrap();
        let new = settings::validate(&settings)
            .map_err(SaveError::Invalid)?
            .keeping_picker_memory_of(&current);
        (new, current.server_url.clone())
    };
    // The saved token was saved for the saved address: moving to another server with it kept
    // would send it somewhere it was never meant to go.
    if settings::token_needed_again(
        &old_server,
        &new.server_url,
        matches!(token, TokenChange::Keep),
        state.token.has(),
    ) {
        return Err(SaveError::Invalid(vec![SettingsIssue::TokenNeeded]));
    }

    // Hotkeys first: they are the part that can be refused by another program, and the only
    // part that needs undoing. Registering a pair that is registered already is skipped; a
    // pair Windows refused is not recorded as registered, so saving it again tries again.
    let registered = state.registered_hotkeys.lock().unwrap().clone();
    let previous = state.requested_hotkeys.lock().unwrap().clone();
    let changed = hotkeys::needs_registering(registered.as_ref(), &new.hotkeys);
    if changed {
        let status = hotkeys::register_all(&app, &new.hotkeys);
        if !status.all_registered() {
            if let Some(old) = &previous {
                hotkeys::register_all(&app, old);
            }
            return Err(SaveError::Hotkey(status));
        }
    }

    let stored = match token {
        TokenChange::Keep => Ok(()),
        TokenChange::Set(value) => state.token.set(&value),
        TokenChange::Clear => state.token.clear(),
    };
    if let Err(e) = stored {
        if changed && let Some(old) = &previous {
            hotkeys::register_all(&app, old);
        }
        return Err(SaveError::Storage(e.to_string()));
    }

    if let Err(e) = state.settings_file.save(&new) {
        if changed && let Some(old) = &previous {
            hotkeys::register_all(&app, old);
        }
        return Err(SaveError::Storage(e.to_string()));
    }
    let device = DeviceChoice::from_setting(&new.audio_device);
    *state.settings.lock().unwrap() = new;
    // A no-op when it is the same device; otherwise the recorder reopens on the new one.
    state.audio.set_device(device);

    let view = settings_view(&state);
    let _ = app.emit(EVENT_SETTINGS_CHANGED, view.clone());
    Ok(view)
}

/// Saving over a settings file that could not be read would destroy it, so nothing is saved
/// until the Scanner has been restarted with the file readable.
fn unreadable_message(state: &AppState) -> Option<String> {
    state
        .settings_unreadable
        .lock()
        .unwrap()
        .as_ref()
        .map(|why| format!("the settings file could not be read, so it was left as it is: {why}"))
}

fn refuse_while_unreadable(state: &AppState) -> Result<(), SaveError> {
    match unreadable_message(state) {
        Some(message) => Err(SaveError::Storage(message)),
        None => Ok(()),
    }
}

/// Saves the settings with one change to what the picker remembers (a Source, the Study List
/// choice), then tells every window.
fn change_remembered<E: std::fmt::Display>(
    app: &AppHandle<Wry>,
    state: &AppState,
    change: impl FnOnce(&mut Settings) -> Result<(), E>,
) -> Result<SettingsView, String> {
    if let Some(message) = unreadable_message(state) {
        return Err(message);
    }
    let mut next = state.settings.lock().unwrap().clone();
    change(&mut next).map_err(|e| e.to_string())?;
    state
        .settings_file
        .save(&next)
        .map_err(|e| format!("the settings could not be saved: {e}"))?;
    *state.settings.lock().unwrap() = next;
    let view = settings_view(state);
    let _ = app.emit(EVENT_SETTINGS_CHANGED, view.clone());
    Ok(view)
}

/// Remembers the Source the Learner chose for a program, as that program's default next time.
#[tauri::command]
pub fn remember_source(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    program: String,
    source: String,
) -> Result<SettingsView, String> {
    change_remembered(&app, &state, |s| s.remember_source(&program, &source))
}

/// Forgets a program's remembered Source: its default is the window's title again.
#[tauri::command]
pub fn forget_source(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    program: String,
) -> Result<SettingsView, String> {
    change_remembered(&app, &state, |s| s.forget_source(&program).map(|_| ()))
}

/// Remembers the picker's "Add to a MaruMori Study List" option: whether it is ticked and the
/// key of the list chosen (empty for none), so the next capture starts the same way.
#[tauri::command]
pub fn remember_study_list(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    enabled: bool,
    list_key: String,
) -> Result<SettingsView, String> {
    change_remembered(&app, &state, |s| s.remember_study_list(enabled, &list_key))
}

/// Opens a MaruMori page in the default browser. Only `https://marumori.io/...` addresses are
/// opened (see `opener.rs`).
#[tauri::command]
pub fn open_marumori_url(url: String) -> Result<(), String> {
    opener::open_marumori_url(&url).map_err(|e| e.to_string())
}

/// A request for the Mining routes of the server, carried for the webview (see `http.rs`).
///
/// The body is the request's raw bytes and the details ride in headers, so a picture goes
/// through without being turned into text: `x-vjt-method`, `x-vjt-path`, `x-vjt-content-type`
/// and `x-vjt-accept`. The settings window may also aim one request at an address and a token
/// it has typed but not saved yet (`x-vjt-base-url`, `x-vjt-token`), to test the connection.
#[tauri::command]
pub async fn api_request(
    window: WebviewWindow<Wry>,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> Result<Response, ApiError> {
    let headers = request.headers();
    let header = |name: &str| -> Option<String> {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string)
    };
    let method = http::parse_method(&header("x-vjt-method").unwrap_or_default())?;
    let path = header("x-vjt-path").ok_or_else(|| ApiError::BadRequest("no path".into()))?;

    // Only the settings window may aim a request elsewhere than the saved address, and the
    // saved token only ever goes to the saved address (see `http::resolve_credentials`).
    let (override_base, override_token) = if window.label() == app_windows::SETTINGS {
        (
            header("x-vjt-base-url"),
            header("x-vjt-token")
                .map(|t| crate::secrets::clean_token(&t).to_string())
                .filter(|t| !t.is_empty()),
        )
    } else {
        (None, None)
    };
    let saved_base = state.settings.lock().unwrap().server_url.clone();
    let (base, token) = http::resolve_credentials(
        &saved_base,
        override_base.as_deref(),
        override_token.as_deref(),
        || state.token.get(),
    )?;

    let body = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => Vec::new(),
    };
    let packed = http::send(
        &state.http,
        &base,
        &token,
        ApiRequest {
            method,
            path,
            content_type: header("x-vjt-content-type"),
            accept: header("x-vjt-accept"),
            body,
        },
    )
    .await?;
    Ok(Response::new(packed))
}

/// The latest capture, or why there is none.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureView {
    pub capture: Option<CaptureInfo>,
    pub failure: Option<CaptureFailure>,
}

#[tauri::command]
pub fn get_capture_view(state: State<'_, AppState>) -> CaptureView {
    CaptureView {
        capture: state
            .last_capture
            .lock()
            .unwrap()
            .as_ref()
            .map(|c| c.info.clone()),
        failure: state.last_failure.lock().unwrap().clone(),
    }
}

/// One of the last capture's pictures as raw bytes: `box` (PNG) or `snapshot` (WebP). Asking
/// for a capture that has since been replaced is an error, so the picker never pairs the text
/// of one capture with the picture of another.
#[tauri::command]
pub fn get_capture_image(
    state: State<'_, AppState>,
    id: u64,
    kind: String,
) -> Result<Response, String> {
    let guard = state.last_capture.lock().unwrap();
    let capture = guard
        .as_ref()
        .filter(|c| c.info.id == id)
        .ok_or_else(|| "that capture has been replaced".to_string())?;
    match kind.as_str() {
        "box" => Ok(Response::new(capture.box_png.clone())),
        "snapshot" => Ok(Response::new(capture.snapshot_webp.clone())),
        other => Err(format!("no picture called {other}")),
    }
}

#[tauri::command]
pub fn overlay_commit(app: AppHandle<Wry>, css_box: CssBox, viewport: CssSize) {
    overlay::commit(&app, css_box, viewport);
}

#[tauri::command]
pub fn overlay_cancel(app: AppHandle<Wry>) {
    overlay::cancel(&app);
}

#[tauri::command]
pub fn open_settings(app: AppHandle<Wry>) {
    app_windows::show_settings(&app);
}

/// Hides the calling window (closing a window of a tray app hides it).
#[tauri::command]
pub fn hide_window(window: WebviewWindow<Wry>) {
    let _ = window.hide();
}

#[tauri::command]
pub fn set_tray_labels(app: AppHandle<Wry>, state: State<'_, AppState>, labels: TrayLabels) {
    if let Some(tray) = app.try_state::<TrayMenu>() {
        tray.apply_labels(labels, state.audio.status());
    }
}

/// The audio buffer as the settings window shows it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioState {
    pub paused: bool,
    pub status: AudioStatus,
}

fn audio_state(state: &AppState) -> AudioState {
    AudioState {
        paused: state.audio.is_paused(),
        status: state.audio.status(),
    }
}

/// Shows the buffer's state everywhere it is shown: the tray (menu item, tooltip, icon dot)
/// and the settings window (an `audio-state` event). Called after the state changes, from the
/// tray, the commands, and the recorder when it finds or loses a device.
pub fn publish_audio_state(app: &AppHandle<Wry>) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let view = audio_state(&state);
    if let Some(tray) = app.try_state::<TrayMenu>() {
        tray.refresh_audio(view.status);
    }
    let _ = app.emit(EVENT_AUDIO_STATE, view);
}

#[tauri::command]
pub fn get_audio_state(state: State<'_, AppState>) -> AudioState {
    audio_state(&state)
}

#[tauri::command]
pub fn set_audio_paused(
    app: AppHandle<Wry>,
    state: State<'_, AppState>,
    paused: bool,
) -> AudioState {
    state.audio.set_paused(paused);
    publish_audio_state(&app);
    audio_state(&state)
}

/// The output devices that can be recorded, for the settings window's list.
#[tauri::command]
pub async fn list_audio_devices() -> Result<Vec<AudioDevice>, String> {
    // Enumerating talks to Windows' audio service, which can take a moment.
    tauri::async_runtime::spawn_blocking(audio::list_devices)
        .await
        .map_err(|e| e.to_string())
}

/// Cuts the Voice Clip from the last capture's frozen sound: Opus in Ogg, `start_ms` to
/// `end_ms` from the start of the sound (made to fit the buffer and 15 s), as raw bytes. Asking
/// for a capture that has since been replaced is an error, like `get_capture_image`.
#[tauri::command]
pub async fn encode_voice_clip(
    state: State<'_, AppState>,
    id: u64,
    start_ms: u32,
    end_ms: u32,
) -> Result<Response, String> {
    let samples = {
        let guard = state.last_capture.lock().unwrap();
        let capture = guard
            .as_ref()
            .filter(|c| c.info.id == id)
            .ok_or_else(|| "that capture has been replaced".to_string())?;
        capture.audio_samples.clone()
    };
    // About a tenth of a second of work for a long clip: not on the thread that draws windows.
    let clip = tauri::async_runtime::spawn_blocking(move || {
        audio::cut_voice_clip(&samples, start_ms, end_ms)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    Ok(Response::new(clip))
}

#[cfg(test)]
mod tests {
    /// Every command must be listed in build.rs (which makes it a permission a capability
    /// can grant) and in the invoke handler (lib.rs); a command in only one place would
    /// silently not work.
    #[test]
    fn every_command_is_in_the_build_script_and_the_handler() {
        let source = include_str!("commands.rs");
        let build = include_str!("../build.rs");
        let lib = include_str!("lib.rs");
        let mut names = Vec::new();
        let mut lines = source.lines();
        while let Some(line) = lines.next() {
            if line.trim() == "#[tauri::command]"
                && let Some(def) = lines.next()
            {
                let name = def
                    .trim()
                    .trim_start_matches("pub ")
                    .trim_start_matches("async ")
                    .trim_start_matches("fn ")
                    .split('(')
                    .next()
                    .unwrap()
                    .to_string();
                names.push(name);
            }
        }
        assert!(names.len() >= 14, "found only {names:?}");
        for name in names {
            assert!(
                build.contains(&format!("\"{name}\"")),
                "{name} is not in build.rs"
            );
            assert!(
                lib.contains(&format!("commands::{name}")),
                "{name} is not in lib.rs"
            );
        }
    }
}
