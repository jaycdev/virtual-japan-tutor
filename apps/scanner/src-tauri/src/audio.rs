//! The system-audio buffer's seam.
//!
//! The next step of the Scanner (issue #152, part 2) records the last 30 seconds of system
//! audio (WASAPI loopback) so a Voice Clip can be cut when a sentence is mined. This part has
//! no recorder yet, only what the tray and the commands need to talk to one: whether the
//! buffer is paused. The recorder will own a [`AudioBuffer`], start and stop its loopback
//! stream from `set_paused`, and add its own commands (the waveform, the clip).

use std::sync::atomic::{AtomicBool, Ordering};

/// The buffer's on/off switch. Recording is on until the Learner pauses it from the tray.
#[derive(Debug, Default)]
pub struct AudioBuffer {
    paused: AtomicBool,
}

impl AudioBuffer {
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    /// Pauses or resumes the buffer. Returns the new state.
    ///
    /// Seam: the recorder stops or restarts its loopback stream here.
    pub fn set_paused(&self, paused: bool) -> bool {
        self.paused.store(paused, Ordering::SeqCst);
        paused
    }

    /// Flips the state, for the tray's one menu item. Returns the new state.
    pub fn toggle(&self) -> bool {
        let now_paused = !self.is_paused();
        self.set_paused(now_paused)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_buffer_starts_recording_and_toggles() {
        let buffer = AudioBuffer::default();
        assert!(!buffer.is_paused());
        assert!(buffer.toggle());
        assert!(buffer.is_paused());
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
}
