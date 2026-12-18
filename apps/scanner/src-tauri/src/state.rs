//! The app's shared state, managed by Tauri and handed to every command.

use std::sync::Mutex;
use std::sync::atomic::AtomicBool;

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

pub struct AppState {
    pub settings_file: SettingsFile,
    pub settings: Mutex<Settings>,
    pub token: TokenCache,
    pub http: reqwest::Client,
    pub hotkey_status: Mutex<HotkeyStatus>,
    /// The hotkeys that are really registered right now (canonical text).
    pub registered_hotkeys: Mutex<Option<crate::settings::Hotkeys>>,
    /// The last box the Learner drew, in physical virtual-desktop pixels.
    pub last_box: Mutex<Option<Rect>>,
    pub last_capture: Mutex<Option<StoredCapture>>,
    /// Set when the latest attempt produced nothing; cleared by the next capture.
    pub last_failure: Mutex<Option<crate::flow::CaptureFailure>>,
    pub capture_counter: Mutex<u64>,
    /// True while the overlay is up.
    pub overlay_open: AtomicBool,
    /// True while a capture is being taken and encoded; a second hotkey press waits it out.
    pub capturing: AtomicBool,
    pub audio: AudioBuffer,
}

impl AppState {
    pub fn new(settings_file: SettingsFile, token: TokenCache) -> Self {
        let settings = settings_file.load();
        Self {
            settings_file,
            settings: Mutex::new(settings),
            token,
            http: crate::http::build_client(),
            hotkey_status: Mutex::new(HotkeyStatus::default()),
            registered_hotkeys: Mutex::new(None),
            last_box: Mutex::new(None),
            last_capture: Mutex::new(None),
            last_failure: Mutex::new(None),
            capture_counter: Mutex::new(0),
            overlay_open: AtomicBool::new(false),
            capturing: AtomicBool::new(false),
            audio: AudioBuffer::default(),
        }
    }

    pub fn next_capture_id(&self) -> u64 {
        let mut counter = self.capture_counter.lock().unwrap();
        *counter += 1;
        *counter
    }
}
