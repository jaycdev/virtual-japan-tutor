//! The sound card, through WASAPI loopback: a capture stream opened on an output device
//! records what that device plays.
//!
//! Shared mode, event-driven, in the device's own mix format (what the Windows mixer already
//! produces, so no conversion happens inside Windows); [`super::convert`] and
//! [`super::resample`] turn it into mono at 48 kHz. The stream gives nothing while nothing
//! plays, so a read that times out is an answer, not an error; a device that is removed shows
//! up as an error from the packet queries.

use std::time::Duration;

use wasapi::{
    AudioCaptureClient, AudioClient, DeviceEnumerator, Direction, Handle, SampleType, StreamMode,
    WasapiError, initialize_mta,
};

use super::convert::{ChannelLayout, SampleFormat, append_packet};
use super::recorder::{Backend, OpenError, Stream, StreamError};
use super::{AudioDevice, DeviceChoice};

/// Windows' audio endpoints, on the thread that records.
pub struct SoundCard {
    enumerator: Option<DeviceEnumerator>,
}

impl SoundCard {
    /// Must be called on the thread that will use it: COM objects belong to the thread that
    /// made them.
    pub fn new() -> Self {
        // An error here means COM was already set up on this thread, in a mode that is just
        // as good for this.
        let _ = initialize_mta();
        Self {
            enumerator: DeviceEnumerator::new().ok(),
        }
    }

    fn enumerator(&mut self) -> Result<&DeviceEnumerator, OpenError> {
        if self.enumerator.is_none() {
            self.enumerator = DeviceEnumerator::new().ok();
        }
        self.enumerator
            .as_ref()
            .ok_or_else(|| OpenError("the audio device list is not available".into()))
    }
}

fn open_error(e: WasapiError) -> OpenError {
    OpenError(e.to_string())
}

impl Backend for SoundCard {
    fn open(&mut self, choice: &DeviceChoice) -> Result<Box<dyn Stream>, OpenError> {
        let enumerator = self.enumerator()?;
        let device = match choice {
            DeviceChoice::Default => enumerator.get_default_device(Direction::Render),
            DeviceChoice::Device(id) => enumerator.get_device(id),
        }
        .map_err(open_error)?;
        let id = device.get_id().map_err(open_error)?;

        let mut client = device.get_iaudioclient().map_err(open_error)?;
        let mix = client.get_mixformat().map_err(open_error)?;
        let bits = mix.get_bitspersample();
        let format = match (mix.get_subformat().map_err(open_error)?, bits) {
            (SampleType::Float, 32) => SampleFormat::F32,
            (SampleType::Int, 16) => SampleFormat::I16,
            (SampleType::Int, 24) => SampleFormat::I24,
            (SampleType::Int, 32) => SampleFormat::I32,
            _ => return Err(OpenError(format!("an unsupported sample format ({mix})"))),
        };
        let (period, _) = client.get_device_period().map_err(open_error)?;
        // A render device opened for capture is loopback.
        client
            .initialize_client(
                &mix,
                Direction::Capture,
                StreamMode::EventsShared {
                    autoconvert: false,
                    buffer_duration_hns: period,
                },
                None,
            )
            .map_err(open_error)?;
        let event = client.set_get_eventhandle().map_err(open_error)?;
        let capture = client.get_audiocaptureclient().map_err(open_error)?;
        client.start_stream().map_err(open_error)?;

        Ok(Box::new(Loopback {
            id,
            client,
            capture,
            event,
            format,
            layout: ChannelLayout::from_mask(
                mix.get_dwchannelmask(),
                usize::from(mix.get_nchannels()),
            ),
            rate: mix.get_samplespersec(),
            frame_bytes: mix.get_blockalign() as usize,
            bytes: Vec::new(),
        }))
    }

    fn default_device_id(&mut self) -> Option<String> {
        let enumerator = self.enumerator().ok()?;
        enumerator
            .get_default_device(Direction::Render)
            .ok()?
            .get_id()
            .ok()
    }
}

struct Loopback {
    id: String,
    client: AudioClient,
    capture: AudioCaptureClient,
    event: Handle,
    format: SampleFormat,
    layout: ChannelLayout,
    rate: u32,
    frame_bytes: usize,
    /// One packet's bytes, kept between reads.
    bytes: Vec<u8>,
}

fn lost(e: WasapiError) -> StreamError {
    StreamError(e.to_string())
}

impl Stream for Loopback {
    fn sample_rate(&self) -> u32 {
        self.rate
    }

    fn device_id(&self) -> &str {
        &self.id
    }

    fn read(&mut self, timeout: Duration, out: &mut Vec<f32>) -> Result<bool, StreamError> {
        // A timeout is not an error: nothing is playing. The packet query below still tells
        // a device that has been removed (its events stop, but the query then fails).
        let _ = self.event.wait_for_event(timeout.as_millis() as u32);
        let mut got = false;
        loop {
            let frames = match self.capture.get_next_packet_size().map_err(lost)? {
                Some(frames) if frames > 0 => frames as usize,
                _ => break,
            };
            let needed = frames * self.frame_bytes;
            if self.bytes.len() < needed {
                self.bytes.resize(needed, 0);
            }
            let (read, info) = self
                .capture
                .read_from_device(&mut self.bytes[..needed])
                .map_err(lost)?;
            let read_bytes = read as usize * self.frame_bytes;
            append_packet(
                &self.bytes[..read_bytes],
                info.flags.silent,
                self.format,
                &self.layout,
                out,
            );
            got |= read > 0;
        }
        Ok(got)
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        let _ = self.client.stop_stream();
    }
}

/// The active output devices.
pub fn list_devices() -> Vec<AudioDevice> {
    let _ = initialize_mta();
    let Ok(enumerator) = DeviceEnumerator::new() else {
        return Vec::new();
    };
    let default = enumerator
        .get_default_device(Direction::Render)
        .and_then(|d| d.get_id())
        .ok();
    let Ok(collection) = enumerator.get_device_collection(Direction::Render) else {
        return Vec::new();
    };
    let count = collection.get_nbr_devices().unwrap_or(0);
    (0..count)
        .filter_map(|index| {
            let device = collection.get_device_at_index(index).ok()?;
            let id = device.get_id().ok()?;
            let name = device.get_friendlyname().unwrap_or_else(|_| id.clone());
            Some(AudioDevice {
                is_default: default.as_deref() == Some(id.as_str()),
                id,
                name,
            })
        })
        .collect()
}
