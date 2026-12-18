//! From what the sound card hands over to what the buffer keeps: interleaved samples of the
//! device's own format, mixed down to one channel of `f32` the way a surround mix is normally
//! folded down: the centre (where film and game dialogue sits) at high weight, the surrounds
//! quieter, the subwoofer dropped.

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

const FRONT_CENTRE: f32 = std::f32::consts::FRAC_1_SQRT_2;
const SURROUND: f32 = 0.5 * std::f32::consts::FRAC_1_SQRT_2;

/// How much each channel counts in the mono mix, in the order the channels sit in a frame.
///
/// The weights are the usual stereo fold-down (ITU-R BS.775: centre and surrounds at -3 dB
/// into each side) followed by the average of the two sides, so a voice in the centre of a
/// 5.1 mix comes out at 71 % of its level instead of the 17 % a plain average of six
/// channels would give. The low-frequency channel carries no speech and is dropped.
#[derive(Clone, Debug, PartialEq)]
pub struct ChannelLayout {
    weights: Vec<f32>,
}

/// The weight of one speaker position, by its bit in a WAVEFORMATEXTENSIBLE channel mask.
fn weight_of_mask_bit(bit: u32) -> f32 {
    match bit {
        0 | 1 => 0.5,       // front left, front right
        2 => FRONT_CENTRE,  // front centre
        3 => 0.0,           // low-frequency effects
        4 | 5 => SURROUND,  // back left, back right
        6..=8 => 0.5,       // front left/right of centre, back centre
        9 | 10 => SURROUND, // side left, side right
        _ => 0.25,          // the height channels
    }
}

impl ChannelLayout {
    /// The layout a device reports: its channel mask and how many channels it has. A mask
    /// that is missing, or does not describe that many channels, falls back to the layout
    /// that channel count normally means.
    pub fn from_mask(mask: u32, channels: usize) -> Self {
        if mask != 0 && mask.count_ones() as usize == channels {
            let weights = (0..32)
                .filter(|bit| mask & (1 << bit) != 0)
                .map(weight_of_mask_bit)
                .collect();
            return Self { weights };
        }
        Self::for_channel_count(channels)
    }

    /// The usual layout for a channel count when no mask says otherwise.
    pub fn for_channel_count(channels: usize) -> Self {
        // The mask bits of 7.1 in frame order: front left and right, centre, LFE, back left
        // and right, side left and right.
        const SEVEN_ONE: [u32; 8] = [0, 1, 2, 3, 4, 5, 9, 10];
        let weights = match channels {
            0 | 1 => vec![1.0],
            2 => vec![0.5, 0.5],
            4 => [0, 1, 4, 5].map(weight_of_mask_bit).to_vec(),
            6 | 8 => SEVEN_ONE[..channels]
                .iter()
                .map(|bit| weight_of_mask_bit(*bit))
                .collect(),
            n => vec![1.0 / n as f32; n],
        };
        Self { weights }
    }

    pub fn channels(&self) -> usize {
        self.weights.len()
    }
}

/// Appends the mono mix of `bytes` to `out`: each frame (one sample per channel) becomes
/// the weighted sum of its channels. A trailing partial frame is ignored. `out` keeps its
/// allocation between calls, so recording does not allocate once it has warmed up.
pub fn downmix_to_mono(
    bytes: &[u8],
    format: SampleFormat,
    layout: &ChannelLayout,
    out: &mut Vec<f32>,
) {
    let width = format.bytes_per_sample();
    let frame = width * layout.channels();
    out.reserve(bytes.len() / frame);
    for frame_bytes in bytes.chunks_exact(frame) {
        let mut sum = 0.0;
        for (sample, weight) in frame_bytes.chunks_exact(width).zip(&layout.weights) {
            sum += format.read(sample) * weight;
        }
        // Loud material in every channel at once could add up past full scale.
        out.push(sum.clamp(-1.0, 1.0));
    }
}

/// Appends one packet from the sound card. A packet WASAPI flags as silent
/// (AUDCLNT_BUFFERFLAGS_SILENT) has no meaningful bytes in it, whatever they hold, so it is
/// written as the same number of silent frames, which keeps the buffer's clock true.
pub fn append_packet(
    bytes: &[u8],
    silent: bool,
    format: SampleFormat,
    layout: &ChannelLayout,
    out: &mut Vec<f32>,
) {
    if silent {
        let frames = bytes.len() / (format.bytes_per_sample() * layout.channels());
        out.resize(out.len() + frames, 0.0);
    } else {
        downmix_to_mono(bytes, format, layout, out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// FL FR FC LFE BL BR: the mask of a 5.1 device.
    const MASK_5_1: u32 = 0x3F;
    /// 5.1 plus side left and right.
    const MASK_7_1: u32 = 0x63F;

    fn f32_bytes(samples: &[f32]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    fn mix(bytes: &[u8], format: SampleFormat, channels: usize) -> Vec<f32> {
        let mut out = Vec::new();
        downmix_to_mono(
            bytes,
            format,
            &ChannelLayout::for_channel_count(channels),
            &mut out,
        );
        out
    }

    fn frame_5_1(fl: f32, fr: f32, fc: f32, lfe: f32, bl: f32, br: f32) -> Vec<u8> {
        f32_bytes(&[fl, fr, fc, lfe, bl, br])
    }

    fn mono_of(bytes: &[u8], layout: &ChannelLayout) -> f32 {
        let mut out = Vec::new();
        downmix_to_mono(bytes, SampleFormat::F32, layout, &mut out);
        assert_eq!(out.len(), 1);
        out[0]
    }

    #[test]
    fn mono_float_passes_through() {
        let out = mix(&f32_bytes(&[0.5, -0.25, 1.0]), SampleFormat::F32, 1);
        assert_eq!(out, vec![0.5, -0.25, 1.0]);
    }

    #[test]
    fn stereo_is_averaged_per_frame() {
        let out = mix(
            &f32_bytes(&[1.0, 0.0, 0.5, 0.5, -1.0, 1.0]),
            SampleFormat::F32,
            2,
        );
        assert_eq!(out, vec![0.5, 0.5, 0.0]);
    }

    #[test]
    fn a_partial_trailing_frame_is_ignored() {
        let mut bytes = f32_bytes(&[0.5, 0.5, 0.25]);
        bytes.extend_from_slice(&[0, 0]);
        assert_eq!(mix(&bytes, SampleFormat::F32, 2), vec![0.5]);
    }

    #[test]
    fn it_appends_to_what_is_there() {
        let mut out = vec![9.0];
        downmix_to_mono(
            &f32_bytes(&[0.5]),
            SampleFormat::F32,
            &ChannelLayout::for_channel_count(1),
            &mut out,
        );
        assert_eq!(out, vec![9.0, 0.5]);
    }

    #[test]
    fn sixteen_bit_integers_are_scaled_to_unit_range() {
        let bytes: Vec<u8> = [i16::MAX, i16::MIN, 0]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        let out = mix(&bytes, SampleFormat::I16, 1);
        assert!((out[0] - 0.99997).abs() < 1e-4);
        assert_eq!(out[1], -1.0);
        assert_eq!(out[2], 0.0);
    }

    #[test]
    fn twenty_four_bit_packed_integers_keep_their_sign() {
        // -0.5 is 0xC00000 in 24 bits; +0.5 is 0x400000.
        let bytes = [0x00, 0x00, 0xC0, 0x00, 0x00, 0x40];
        assert_eq!(mix(&bytes, SampleFormat::I24, 1), vec![-0.5, 0.5]);
    }

    #[test]
    fn thirty_two_bit_integers_are_scaled_to_unit_range() {
        let bytes: Vec<u8> = [i32::MIN, 1 << 30]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        assert_eq!(mix(&bytes, SampleFormat::I32, 1), vec![-1.0, 0.5]);
    }

    #[test]
    fn no_channels_does_not_divide_by_zero() {
        assert_eq!(mix(&f32_bytes(&[0.5]), SampleFormat::F32, 0), vec![0.5]);
    }

    #[test]
    fn centre_dialogue_in_5_1_keeps_most_of_its_level() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        let level = mono_of(&frame_5_1(0.0, 0.0, 0.8, 0.0, 0.0, 0.0), &layout);
        // -3 dB: 0.8 * 0.7071. A plain average of six channels would give 0.133.
        assert!(
            (level - 0.8 * std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-5,
            "{level}"
        );
        assert!(level > 4.0 * (0.8 / 6.0));
    }

    #[test]
    fn the_subwoofer_is_dropped() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        assert_eq!(
            mono_of(&frame_5_1(0.0, 0.0, 0.0, 1.0, 0.0, 0.0), &layout),
            0.0
        );
    }

    #[test]
    fn the_surrounds_count_for_less_than_the_front() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        let front = mono_of(&frame_5_1(0.5, 0.0, 0.0, 0.0, 0.0, 0.0), &layout);
        let back = mono_of(&frame_5_1(0.0, 0.0, 0.0, 0.0, 0.5, 0.0), &layout);
        assert!(back > 0.0 && back < front, "{back} {front}");
    }

    #[test]
    fn a_front_pair_in_5_1_matches_the_stereo_average() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        let level = mono_of(&frame_5_1(0.6, 0.2, 0.0, 0.0, 0.0, 0.0), &layout);
        assert!((level - 0.4).abs() < 1e-6, "{level}");
    }

    #[test]
    fn seven_one_uses_its_side_channels_too() {
        let layout = ChannelLayout::from_mask(MASK_7_1, 8);
        assert_eq!(layout.channels(), 8);
        let side = f32_bytes(&[0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.5, 0.0]);
        let level = mono_of(&side, &layout);
        assert!(level > 0.0 && level < 0.5, "{level}");
        let centre = f32_bytes(&[0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0]);
        assert!(mono_of(&centre, &layout) > level);
    }

    #[test]
    fn without_a_usable_mask_the_channel_count_decides() {
        let by_count = ChannelLayout::for_channel_count(6);
        assert_eq!(ChannelLayout::from_mask(0, 6), by_count);
        // A mask for 2 channels on a device that says it has 6 is not believed.
        assert_eq!(ChannelLayout::from_mask(0x3, 6), by_count);
        assert_eq!(by_count, ChannelLayout::from_mask(MASK_5_1, 6));
        assert_eq!(
            ChannelLayout::for_channel_count(8),
            ChannelLayout::from_mask(MASK_7_1, 8)
        );
    }

    #[test]
    fn an_odd_channel_count_is_a_plain_average() {
        let layout = ChannelLayout::for_channel_count(3);
        assert!((mono_of(&f32_bytes(&[0.3, 0.3, 0.3]), &layout) - 0.3).abs() < 1e-6);
    }

    #[test]
    fn loud_surround_material_cannot_pass_full_scale() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        assert_eq!(
            mono_of(&frame_5_1(1.0, 1.0, 1.0, 1.0, 1.0, 1.0), &layout),
            1.0
        );
        assert_eq!(
            mono_of(&frame_5_1(-1.0, -1.0, -1.0, 1.0, -1.0, -1.0), &layout),
            -1.0
        );
    }

    #[test]
    fn a_silent_packet_is_written_as_silence_whatever_its_bytes_hold() {
        let layout = ChannelLayout::from_mask(MASK_5_1, 6);
        // Two frames of garbage, flagged silent.
        let garbage = f32_bytes(&[0.9; 12]);
        let mut out = vec![0.25];
        append_packet(&garbage, true, SampleFormat::F32, &layout, &mut out);
        assert_eq!(out, vec![0.25, 0.0, 0.0]);
    }

    #[test]
    fn a_packet_not_flagged_silent_is_mixed_down() {
        let layout = ChannelLayout::for_channel_count(2);
        let mut out = Vec::new();
        append_packet(
            &f32_bytes(&[1.0, 0.0]),
            false,
            SampleFormat::F32,
            &layout,
            &mut out,
        );
        assert_eq!(out, vec![0.5]);
    }
}
