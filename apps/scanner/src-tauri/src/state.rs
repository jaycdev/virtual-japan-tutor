//! The app's shared state, managed by Tauri and handed to every command.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::audio::{self, AudioBuffer, AudioInfo, FrozenAudio};
use crate::capture::{CaptureData, SnapshotSource, WindowMeta};
use crate::geometry::Rect;
use crate::secrets::TokenCache;
use crate::settings::{Settings, SettingsFile};

/// Why a hotkey is not active, per hotkey. `None` means it is registered.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyStatus {
    pub select_box: Option<String>,
    pub repeat_box: Option<String>,
}

impl HotkeyStatus {
    pub fn all_registered(&self) -> bool {
        self.select_box.is_none() && self.repeat_box.is_none()
    }
}

/// What the picker is told about a capture. The pictures themselves are fetched apart
/// (`get_capture_image`) as bytes, so they never pass through JSON.
///
/// Seam for the full picker: this and the two images are the whole input of a mining session.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInfo {
    /// Counts up from 1 for each capture in this run; a new capture replaces the last.
    pub id: u64,
    /// When the capture was taken, in milliseconds since the Unix epoch.
    pub captured_at_ms: u64,
    pub box_width: u32,
    pub box_height: u32,
    pub snapshot_width: u32,
    pub snapshot_height: u32,
    /// Whether the Snapshot is the window or, as a fallback, the box.
    pub snapshot_source: SnapshotSource,
    /// The window under the box: its title and process name (the Source default).
    pub window: Option<WindowMeta>,
    /// The sound of the 30 s before the capture: its waveform and the voice found on it.
    pub audio: AudioInfo,
}

/// The last capture, pictures included.
pub struct StoredCapture {
    pub info: CaptureInfo,
    pub box_png: Vec<u8>,
    pub snapshot_webp: Vec<u8>,
    /// The frozen sound, mono at 48 kHz; the Voice Clip is cut from it.
    pub audio_samples: Vec<f32>,
}

impl StoredCapture {
    pub fn new(id: u64, captured_at_ms: u64, data: CaptureData, audio: FrozenAudio) -> Self {
        let audio_info = audio::describe(&audio);
        Self {
            info: CaptureInfo {
                id,
                captured_at_ms,
                box_width: data.box_width,
                box_height: data.box_height,
                snapshot_width: data.snapshot_width,
                snapshot_height: data.snapshot_height,
                snapshot_source: data.snapshot_source,
                window: data.window,
                audio: audio_info,
            },
            box_png: data.box_png,
            snapshot_webp: data.snapshot_webp,
            audio_samples: audio.samples,
        }
    }
}

/// Holds a "busy" flag for as long as it lives. Dropping it lets go, so a capture that
/// panics, or returns early, cannot leave the Scanner refusing every later capture.
#[derive(Debug)]
pub struct BusyGuard(Arc<AtomicBool>);

impl BusyGuard {
    /// Takes the flag, or `None` when something else already holds it.
    pub fn acquire(flag: &Arc<AtomicBool>) -> Option<Self> {
        if flag.swap(true, Ordering::SeqCst) {
            None
        } else {
            Some(Self(Arc::clone(flag)))
        }
    }
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub struct AppState {
    pub settings_file: SettingsFile,
    pub settings: Mutex<Settings>,
    pub token: TokenCache,
    pub http: reqwest::Client,
    pub hotkey_status: Mutex<HotkeyStatus>,
    /// The pair of hotkeys that is registered right now, only when Windows took both of them:
    /// a pair it refused is not recorded here, so saving the same keys again tries again.
    pub registered_hotkeys: Mutex<Option<crate::settings::Hotkeys>>,
    /// The pair most recently asked for, taken or not: what a failed save puts back.
    pub requested_hotkeys: Mutex<Option<crate::settings::Hotkeys>>,
    /// Why the settings file could not be read at startup, if it could not.
    pub settings_unreadable: Mutex<Option<String>>,
    /// The last box the Learner drew, in physical virtual-desktop pixels.
    pub last_box: Mutex<Option<Rect>>,
    pub last_capture: Mutex<Option<StoredCapture>>,
    /// Set when the latest attempt produced nothing; cleared by the next capture.
    pub last_failure: Mutex<Option<crate::flow::CaptureFailure>>,
    pub capture_counter: Mutex<u64>,
    /// True while the overlay is up.
    pub overlay_open: AtomicBool,
    /// True while a capture is being taken and encoded; a second hotkey press is dropped.
    /// Held through a [`BusyGuard`], which lets go however the capture ends.
    pub capturing: Arc<AtomicBool>,
    pub audio: AudioBuffer,
}

impl AppState {
    pub fn new(settings_file: SettingsFile, token: TokenCache, app_version: &str) -> Self {
        // A file that is there but cannot be read is not a first run: keep the defaults in
        // memory, say why, and refuse to save over the real file.
        let (settings, unreadable) = match settings_file.load() {
            Ok(settings) => (settings, None),
            Err(e) => (Settings::default(), Some(e.to_string())),
        };
        Self {
            settings_file,
            settings: Mutex::new(settings),
            settings_unreadable: Mutex::new(unreadable),
            token,
            http: crate::http::build_client(app_version),
            hotkey_status: Mutex::new(HotkeyStatus::default()),
            registered_hotkeys: Mutex::new(None),
            requested_hotkeys: Mutex::new(None),
            last_box: Mutex::new(None),
            last_capture: Mutex::new(None),
            last_failure: Mutex::new(None),
            capture_counter: Mutex::new(0),
            overlay_open: AtomicBool::new(false),
            capturing: Arc::new(AtomicBool::new(false)),
            audio: AudioBuffer::default(),
        }
    }

    pub fn next_capture_id(&self) -> u64 {
        let mut counter = self.capture_counter.lock().unwrap();
        *counter += 1;
        *counter
    }
}
