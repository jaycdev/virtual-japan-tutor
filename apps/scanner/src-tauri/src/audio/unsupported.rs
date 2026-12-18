//! The sound card on a platform with no loopback recording: there is never a device, so the
//! buffer reports "no device" and the rest of the app works unchanged. The Scanner is a
//! Windows app; this keeps `cargo test` working elsewhere.

use super::recorder::{Backend, OpenError, Stream};
use super::{AudioDevice, DeviceChoice};

pub struct SoundCard;

impl SoundCard {
    pub fn new() -> Self {
        SoundCard
    }
}

impl Backend for SoundCard {
    fn open(&mut self, _choice: &DeviceChoice) -> Result<Box<dyn Stream>, OpenError> {
        Err(OpenError("system audio is only recorded on Windows".into()))
    }

    fn default_device_id(&mut self) -> Option<String> {
        None
    }
}

pub fn list_devices() -> Vec<AudioDevice> {
    Vec::new()
}
