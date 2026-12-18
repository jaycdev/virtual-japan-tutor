//! The system-audio buffer (issue #152, ADR 0019, ADR 0020).
//!
//! While the Scanner runs, a recorder thread keeps the last 30 seconds of what the PC plays
//! (WASAPI loopback on the default output device, or the one chosen in settings) in a ring of
//! mono samples at 48 kHz. When a sentence is captured the ring is copied (frozen) into the
//! capture, so later sound cannot overwrite it; the picker is sent a waveform and the stretch
//! of voice found on it, and the Learner's chosen range is encoded as the Voice Clip.
//!
//! - `ring`, `convert`, `resample`: keeping the sound.
//! - `recorder`: the loop that keeps the ring filled, over a `Backend` (`win.rs` on Windows).
//! - `voice`: waveform and voice detection. `clip`: Opus in Ogg. `check`: the server's rules.

mod check;
mod clip;
mod convert;
mod recorder;
mod resample;
mod ring;
mod voice;

#[cfg(windows)]
mod win;
#[cfg(windows)]
use win as platform;

#[cfg(not(windows))]
mod unsupported;
#[cfg(not(windows))]
use unsupported as platform;

use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Instant;

use serde::Serialize;

pub use clip::{ClipError, encode_voice_clip};
pub use voice::{SAMPLE_RATE, clamp_range};

use recorder::{Engine, Shared};
use ring::Ring;

/// How much sound the buffer keeps.
pub const BUFFER_SECONDS: usize = 30;
/// How many values the waveform sent to the picker has.
pub const WAVEFORM_BUCKETS: usize = 600;

/// What the buffer is doing, for the tray and the settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AudioStatus {
    /// Listening to an output device.
    Recording,
    /// Switched off from the tray; nothing is kept.
    Paused,
    /// There is no output device to listen to (or the chosen one is not there).
    NoDevice,
}

/// Which output device to record.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum DeviceChoice {
    /// Whatever Windows plays through now, following it when it changes.
    #[default]
    Default,
    /// One device, by the id Windows gives it.
    Device(String),
}

impl DeviceChoice {
    /// The setting's text: empty is the default device.
    pub fn from_setting(setting: &str) -> Self {
        if setting.is_empty() {
            DeviceChoice::Default
        } else {
            DeviceChoice::Device(setting.to_string())
        }
    }
}

/// An output device the Learner can choose.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    /// Whether Windows plays through it by default now.
    pub is_default: bool,
}

/// The render devices that can be recorded, for the settings window.
pub fn list_devices() -> Vec<AudioDevice> {
    platform::list_devices()
}

/// The sound copied from the buffer at the moment of a capture.
pub struct FrozenAudio {
    /// Mono, 48 kHz, oldest first. Empty when nothing was recorded.
    pub samples: Vec<f32>,
    /// The buffer's state at that moment, which says why `samples` may be empty.
    pub status: AudioStatus,
}

/// What the picker is told about a capture's sound.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioInfo {
    pub status: AudioStatus,
    /// How long the frozen sound is, in milliseconds. Up to 30 s.
    pub duration_ms: u32,
    /// The waveform: peaks from 0 to 255, evenly across the whole duration.
    pub peaks: Vec<u8>,
    /// The stretch of voice found, or `None` when nothing sounds like voice.
    pub selection: Option<Selection>,
}

/// A range of the frozen sound, in milliseconds from its start.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub start_ms: u32,
    pub end_ms: u32,
}

fn samples_to_ms(samples: usize) -> u32 {
    (samples as u64 * 1_000 / u64::from(SAMPLE_RATE)) as u32
}

/// The waveform and the voice found on it, for the picker.
pub fn describe(frozen: &FrozenAudio) -> AudioInfo {
    let selection = voice::detect_voice(&frozen.samples).map(|range| Selection {
        start_ms: samples_to_ms(range.start),
        end_ms: samples_to_ms(range.end),
    });
    AudioInfo {
        status: frozen.status,
        duration_ms: samples_to_ms(frozen.samples.len()),
        peaks: voice::waveform_peaks(&frozen.samples, WAVEFORM_BUCKETS),
        selection,
    }
}

/// Encodes `start_ms..end_ms` of `samples` as a Voice Clip. The range is made to fit first
/// (inside the sound, 100 ms to 15 s), so the Learner's handles can never ask for a clip the
/// server would refuse.
pub fn cut_voice_clip(samples: &[f32], start_ms: u32, end_ms: u32) -> Result<Vec<u8>, ClipError> {
    let to_samples = |ms: u32| ms as usize * SAMPLE_RATE as usize / 1_000;
    let range = clamp_range(to_samples(start_ms), to_samples(end_ms), samples.len())
        .ok_or(ClipError::Empty)?;
    encode_voice_clip(&samples[range])
}

/// The buffer: owned by the app state, started once, paused from the tray.
pub struct AudioBuffer {
    shared: Arc<Shared>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Default for AudioBuffer {
    fn default() -> Self {
        Self {
            shared: Arc::new(Shared::new(
                Ring::new(BUFFER_SECONDS * SAMPLE_RATE as usize),
                DeviceChoice::Default,
            )),
            worker: Mutex::new(None),
        }
    }
}

impl AudioBuffer {
    /// Starts recording on its own thread. `on_status` is called from that thread when the
    /// state changes by itself (a device found or lost). Starting twice does nothing.
    pub fn start(&self, device: DeviceChoice, on_status: impl Fn(AudioStatus) + Send + 'static) {
        let mut worker = self.worker.lock().unwrap();
        if worker.is_some() {
            return;
        }
        self.shared.set_device(device);
        let shared = self.shared.clone();
        let spawned = std::thread::Builder::new()
            .name("scanner-audio".into())
            .spawn(move || {
                let started = Instant::now();
                let backend = platform::SoundCard::new();
                let engine = Engine::new(
                    backend,
                    shared,
                    Box::new(move || started.elapsed()),
                    Box::new(on_status),
                );
                recorder::run(engine);
            });
        match spawned {
            Ok(handle) => *worker = Some(handle),
            // No thread, no recording: the state stays "no device".
            Err(e) => eprintln!("the audio buffer could not start: {e}"),
        }
    }

    pub fn is_paused(&self) -> bool {
        self.shared.is_paused()
    }

    pub fn status(&self) -> AudioStatus {
        self.shared.status()
    }

    /// Pauses or resumes the buffer. Pausing stops listening and empties the buffer at once.
    /// Returns the new state.
    pub fn set_paused(&self, paused: bool) -> bool {
        if paused {
            self.shared.ring.lock().unwrap().clear();
        }
        self.shared.set_paused(paused);
        paused
    }

    /// Flips the state, for the tray's one menu item. Returns the new state.
    pub fn toggle(&self) -> bool {
        let now_paused = !self.is_paused();
        self.set_paused(now_paused)
    }

    /// Changes the output device being recorded; the recorder reopens on it.
    pub fn set_device(&self, device: DeviceChoice) {
        self.shared.set_device(device);
    }

    /// Copies the sound held now. While paused there is none.
    pub fn freeze(&self) -> FrozenAudio {
        let status = self.status();
        let samples = if status == AudioStatus::Paused {
            Vec::new()
        } else {
            self.shared.ring.lock().unwrap().snapshot()
        };
        FrozenAudio { samples, status }
    }
}

impl Drop for AudioBuffer {
    fn drop(&mut self) {
        self.shared.stop();
        if let Some(handle) = self.worker.lock().unwrap().take() {
            let _ = handle.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: usize = SAMPLE_RATE as usize;

    fn tone(seconds: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize)
            .map(|n| 0.3 * (2.0 * std::f32::consts::PI * 220.0 * n as f32 / RATE as f32).sin())
            .collect()
    }

    #[test]
    fn the_buffer_starts_recording_and_toggles() {
        let buffer = AudioBuffer::default();
        assert!(!buffer.is_paused());
        assert!(buffer.toggle());
        assert!(buffer.is_paused());
        assert_eq!(buffer.status(), AudioStatus::Paused);
        assert!(!buffer.toggle());
        assert!(!buffer.is_paused());
    }

    #[test]
    fn setting_the_state_is_idempotent() {
        let buffer = AudioBuffer::default();
        assert!(buffer.set_paused(true));
        assert!(buffer.set_paused(true));
        assert!(!buffer.set_paused(false));
    }

    #[test]
    fn pausing_empties_what_was_recorded() {
        let buffer = AudioBuffer::default();
        buffer.shared.ring.lock().unwrap().push(&tone(1.0));
        assert_eq!(buffer.freeze().samples.len(), RATE);
        buffer.set_paused(true);
        assert!(buffer.shared.ring.lock().unwrap().is_empty());
        let frozen = buffer.freeze();
        assert!(frozen.samples.is_empty());
        assert_eq!(frozen.status, AudioStatus::Paused);
    }

    #[test]
    fn a_frozen_copy_is_not_changed_by_later_sound() {
        let buffer = AudioBuffer::default();
        buffer.shared.ring.lock().unwrap().push(&[0.5; 1_000]);
        let frozen = buffer.freeze();
        buffer.shared.ring.lock().unwrap().push(&[-0.5; 1_000]);
        assert_eq!(frozen.samples, vec![0.5; 1_000]);
        assert_eq!(buffer.freeze().samples.len(), 2_000);
    }

    #[test]
    fn a_buffer_that_was_never_started_has_no_device() {
        let buffer = AudioBuffer::default();
        assert_eq!(buffer.status(), AudioStatus::NoDevice);
    }

    #[test]
    fn the_setting_text_maps_to_a_device_choice() {
        assert_eq!(DeviceChoice::from_setting(""), DeviceChoice::Default);
        assert_eq!(
            DeviceChoice::from_setting("{0.0.0.00000000}.{abc}"),
            DeviceChoice::Device("{0.0.0.00000000}.{abc}".into())
        );
    }

    #[test]
    fn describing_a_capture_gives_a_waveform_and_the_voice_found() {
        let mut samples = vec![0.0; 10 * RATE];
        samples.extend(tone(2.0));
        samples.extend(vec![0.0; 3 * RATE]);
        let info = describe(&FrozenAudio {
            samples,
            status: AudioStatus::Recording,
        });
        assert_eq!(info.duration_ms, 15_000);
        assert_eq!(info.peaks.len(), WAVEFORM_BUCKETS);
        let selection = info.selection.unwrap();
        assert!(
            (9_800..=10_000).contains(&selection.start_ms),
            "{selection:?}"
        );
        assert!(
            (12_000..=12_300).contains(&selection.end_ms),
            "{selection:?}"
        );
    }

    #[test]
    fn describing_silence_selects_nothing() {
        let info = describe(&FrozenAudio {
            samples: vec![0.0; 5 * RATE],
            status: AudioStatus::Recording,
        });
        assert_eq!(info.selection, None);
        assert!(info.peaks.iter().all(|p| *p == 0));
    }

    #[test]
    fn describing_a_paused_capture_has_nothing_to_show() {
        let info = describe(&FrozenAudio {
            samples: Vec::new(),
            status: AudioStatus::Paused,
        });
        assert_eq!(info.status, AudioStatus::Paused);
        assert_eq!(info.duration_ms, 0);
        assert!(info.peaks.is_empty());
        assert_eq!(info.selection, None);
    }

    #[test]
    fn the_info_serialises_in_camel_case() {
        let info = AudioInfo {
            status: AudioStatus::NoDevice,
            duration_ms: 1_500,
            peaks: vec![0, 255],
            selection: Some(Selection {
                start_ms: 100,
                end_ms: 900,
            }),
        };
        assert_eq!(
            serde_json::to_value(&info).unwrap(),
            serde_json::json!({
                "status": "noDevice",
                "durationMs": 1500,
                "peaks": [0, 255],
                "selection": { "startMs": 100, "endMs": 900 }
            })
        );
    }

    #[test]
    fn cutting_a_clip_encodes_the_range_and_fits_it_to_the_limits() {
        let samples = tone(30.0);
        let clip = cut_voice_clip(&samples, 2_000, 4_500).unwrap();
        assert_eq!(check::check_voice_clip(&clip), Ok(2_500 * 48));
        // 20 seconds asked for; 15 are cut.
        let clip = cut_voice_clip(&samples, 0, 20_000).unwrap();
        assert_eq!(check::check_voice_clip(&clip), Ok(15 * 48_000));
        // A range past the end is pulled in.
        let clip = cut_voice_clip(&samples, 29_000, 40_000).unwrap();
        assert_eq!(check::check_voice_clip(&clip), Ok(48_000));
    }

    /// Records the real default output device for four seconds. It needs a sound device, so
    /// it is run by hand on Windows: `cargo test records_the_real -- --ignored --nocapture`.
    /// Play some sound meanwhile and set `VJT_EXPECT_SOUND=1` to also check it was heard.
    #[test]
    #[ignore = "needs a sound device"]
    fn records_the_real_default_output_device() {
        eprintln!("devices: {:?}", list_devices());
        let buffer = AudioBuffer::default();
        buffer.start(DeviceChoice::Default, |status| {
            eprintln!("status: {status:?}")
        });
        std::thread::sleep(std::time::Duration::from_secs(4));
        let frozen = buffer.freeze();
        let peak = frozen.samples.iter().fold(0.0_f32, |p, s| p.max(s.abs()));
        let info = describe(&frozen);
        eprintln!(
            "status {:?}, {} ms recorded, peak {peak:.3}, voice {:?}",
            frozen.status, info.duration_ms, info.selection
        );
        assert_eq!(frozen.status, AudioStatus::Recording);
        // The ring is a timeline: four seconds passed, so about four seconds are in it.
        assert!(
            (3_500..=4_500).contains(&info.duration_ms),
            "{} ms",
            info.duration_ms
        );
        if std::env::var_os("VJT_EXPECT_SOUND").is_some() {
            assert!(peak > 0.01, "nothing was heard");
            let selection = info.selection.expect("a voice");
            let clip =
                cut_voice_clip(&frozen.samples, selection.start_ms, selection.end_ms).unwrap();
            eprintln!("clip: {} bytes", clip.len());
            if let Some(path) = std::env::var_os("VJT_CLIP_OUT") {
                std::fs::write(path, clip).unwrap();
            }
        }
    }

    #[test]
    fn cutting_from_nothing_is_an_error() {
        assert!(cut_voice_clip(&[], 0, 1_000).is_err());
    }
}
