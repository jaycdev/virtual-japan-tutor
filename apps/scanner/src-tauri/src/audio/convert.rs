//! From what the sound card hands over to what the buffer keeps: interleaved samples of the
//! device's own format, averaged down to one channel of `f32`.

/// How one sample is laid out in a packet. WASAPI's shared-mode mix format is almost always
/// 32-bit float, but a device may report integers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SampleFormat {
    F32,
    I16,
    /// Packed in three bytes.
    I24,
    I32,
}

impl SampleFormat {
    pub fn bytes_per_sample(self) -> usize {
        match self {
            SampleFormat::F32 | SampleFormat::I32 => 4,
            SampleFormat::I16 => 2,
            SampleFormat::I24 => 3,
        }
    }

    fn read(self, bytes: &[u8]) -> f32 {
        match self {
            SampleFormat::F32 => f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
            SampleFormat::I16 => i16::from_le_bytes([bytes[0], bytes[1]]) as f32 / 32_768.0,
            SampleFormat::I24 => {
                // Sign-extend by placing the 24 bits at the top of an i32.
                let value = i32::from_le_bytes([0, bytes[0], bytes[1], bytes[2]]);
                value as f32 / 2_147_483_648.0
            }
            SampleFormat::I32 => {
                i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as f32
                    / 2_147_483_648.0
            }
        }
    }
}

/// Appends the mono mix of `bytes` to `out`: each frame (one sample per channel) becomes the
/// average of its channels. A trailing partial frame is ignored. `out` keeps its allocation
/// between calls, so recording does not allocate once it has warmed up.
pub fn downmix_to_mono(bytes: &[u8], format: SampleFormat, channels: usize, out: &mut Vec<f32>) {
    let width = format.bytes_per_sample();
    let channels = channels.max(1);
    let frame = width * channels;
    out.reserve(bytes.len() / frame);
    let scale = 1.0 / channels as f32;
    for frame_bytes in bytes.chunks_exact(frame) {
        let mut sum = 0.0;
        for sample in frame_bytes.chunks_exact(width) {
            sum += format.read(sample);
        }
        out.push(sum * scale);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f32_bytes(samples: &[f32]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    #[test]
    fn mono_float_passes_through() {
        let mut out = Vec::new();
        downmix_to_mono(
            &f32_bytes(&[0.5, -0.25, 1.0]),
            SampleFormat::F32,
            1,
            &mut out,
        );
        assert_eq!(out, vec![0.5, -0.25, 1.0]);
    }

    #[test]
    fn stereo_is_averaged_per_frame() {
        let mut out = Vec::new();
        downmix_to_mono(
            &f32_bytes(&[1.0, 0.0, 0.5, 0.5, -1.0, 1.0]),
            SampleFormat::F32,
            2,
            &mut out,
        );
        assert_eq!(out, vec![0.5, 0.5, 0.0]);
    }

    #[test]
    fn six_channels_are_averaged() {
        let mut out = Vec::new();
        downmix_to_mono(
            &f32_bytes(&[0.6, 0.0, 0.0, 0.0, 0.0, 0.0]),
            SampleFormat::F32,
            6,
            &mut out,
        );
        assert!((out[0] - 0.1).abs() < 1e-6);
    }

    #[test]
    fn a_partial_trailing_frame_is_ignored() {
        let mut bytes = f32_bytes(&[0.5, 0.5, 0.25]);
        bytes.extend_from_slice(&[0, 0]);
        let mut out = Vec::new();
        downmix_to_mono(&bytes, SampleFormat::F32, 2, &mut out);
        assert_eq!(out, vec![0.5]);
    }

    #[test]
    fn it_appends_to_what_is_there() {
        let mut out = vec![9.0];
        downmix_to_mono(&f32_bytes(&[0.5]), SampleFormat::F32, 1, &mut out);
        assert_eq!(out, vec![9.0, 0.5]);
    }

    #[test]
    fn sixteen_bit_integers_are_scaled_to_unit_range() {
        let bytes: Vec<u8> = [i16::MAX, i16::MIN, 0]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        downmix_to_mono(&bytes, SampleFormat::I16, 1, &mut out);
        assert!((out[0] - 0.99997).abs() < 1e-4);
        assert_eq!(out[1], -1.0);
        assert_eq!(out[2], 0.0);
    }

    #[test]
    fn twenty_four_bit_packed_integers_keep_their_sign() {
        // -0.5 is 0xC00000 in 24 bits; +0.5 is 0x400000.
        let bytes = [0x00, 0x00, 0xC0, 0x00, 0x00, 0x40];
        let mut out = Vec::new();
        downmix_to_mono(&bytes, SampleFormat::I24, 1, &mut out);
        assert_eq!(out, vec![-0.5, 0.5]);
    }

    #[test]
    fn thirty_two_bit_integers_are_scaled_to_unit_range() {
        let bytes: Vec<u8> = [i32::MIN, 1 << 30]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        downmix_to_mono(&bytes, SampleFormat::I32, 1, &mut out);
        assert_eq!(out, vec![-1.0, 0.5]);
    }

    #[test]
    fn no_channels_does_not_divide_by_zero() {
        let mut out = Vec::new();
        downmix_to_mono(&f32_bytes(&[0.5]), SampleFormat::F32, 0, &mut out);
        assert_eq!(out, vec![0.5]);
    }
}
