//! What the picker shows of the buffer: a compact waveform, and the stretch of voice to
//! pre-select on it.
//!
//! Voice detection is deliberately simple (issue #152): frame energy against a noise floor
//! that adapts to what the buffer holds, a hangover that bridges the short gaps inside a
//! sentence, and a minimum length. It cannot tell speech from a sound effect or from music
//! that is louder than what surrounds it; the Learner moves the handles. All functions here
//! are pure, over samples at [`SAMPLE_RATE`].

use std::ops::Range;

pub const SAMPLE_RATE: u32 = 48_000;
/// A Voice Clip is at most 15 seconds (ADR 0019).
pub const MAX_CLIP_SAMPLES: usize = 15 * SAMPLE_RATE as usize;
/// The shortest clip the Scanner will cut: 100 ms.
pub const MIN_CLIP_SAMPLES: usize = SAMPLE_RATE as usize / 10;

/// Energy is measured over 20 ms frames.
const FRAME: usize = SAMPLE_RATE as usize / 50;
/// The noise floor is this low quantile of the frame energies: what the buffer is like in its
/// quietest tenth, which is background sound with no voice on top of it.
const NOISE_QUANTILE: f32 = 0.10;
/// A frame is voiced when its energy is this many times the noise floor (about 9.5 dB)...
const NOISE_FACTOR: f32 = 3.0;
/// ...and at least this loud (about -48 dBFS), so a digital silence has no "voice" in its
/// faintest hiss.
const ABSOLUTE_FLOOR: f32 = 0.004;
/// A gap of unvoiced frames this short does not end a stretch: the pauses between words and
/// clauses (300 ms).
const HANGOVER_FRAMES: usize = 15;
/// A stretch shorter than this is a click or a blip, not a line (200 ms).
const MIN_STRETCH_FRAMES: usize = 10;
/// What is kept before and after a stretch, so its first and last sounds are not clipped.
const PAD_BEFORE: usize = SAMPLE_RATE as usize * 15 / 100;
const PAD_AFTER: usize = SAMPLE_RATE as usize / 5;

/// `buckets` peak values for drawing the waveform, each 0 to 255, scaled so the loudest
/// bucket is 255. All zeros for silence. Fewer than `buckets` samples give one value each.
pub fn waveform_peaks(samples: &[f32], buckets: usize) -> Vec<u8> {
    if samples.is_empty() || buckets == 0 {
        return Vec::new();
    }
    let buckets = buckets.min(samples.len());
    let peaks: Vec<f32> = (0..buckets)
        .map(|bucket| {
            let start = bucket * samples.len() / buckets;
            let end = ((bucket + 1) * samples.len() / buckets).max(start + 1);
            samples[start..end]
                .iter()
                .fold(0.0_f32, |peak, s| peak.max(s.abs()))
        })
        .collect();
    let loudest = peaks.iter().fold(0.0_f32, |a, b| a.max(*b));
    // Quieter than this is silence however it is scaled.
    if loudest < 1e-4 {
        return vec![0; buckets];
    }
    peaks
        .iter()
        .map(|p| (p / loudest * 255.0).round() as u8)
        .collect()
}

fn frame_energies(samples: &[f32]) -> Vec<f32> {
    samples
        .chunks(FRAME)
        .map(|frame| (frame.iter().map(|s| s * s).sum::<f32>() / frame.len() as f32).sqrt())
        .collect()
}

/// The last stretch of voice in `samples`, as a sample range, or `None` when nothing sounds
/// like voice. The range is at most 15 seconds: a stretch that is longer keeps its end,
/// since the line just spoken is the one being mined.
pub fn detect_voice(samples: &[f32]) -> Option<Range<usize>> {
    let energies = frame_energies(samples);
    if energies.is_empty() {
        return None;
    }
    let mut sorted = energies.clone();
    sorted.sort_by(f32::total_cmp);
    let noise = sorted[((sorted.len() - 1) as f32 * NOISE_QUANTILE) as usize];
    let threshold = (noise * NOISE_FACTOR).max(ABSOLUTE_FLOOR);

    // Stretches of voiced frames, as frame ranges; a gap up to the hangover joins two.
    let mut stretches: Vec<Range<usize>> = Vec::new();
    for (index, energy) in energies.iter().enumerate() {
        if *energy <= threshold {
            continue;
        }
        match stretches.last_mut() {
            Some(last) if index - last.end <= HANGOVER_FRAMES => last.end = index + 1,
            _ => stretches.push(index..index + 1),
        }
    }
    let last = stretches
        .into_iter()
        .rev()
        .find(|s| s.len() >= MIN_STRETCH_FRAMES)?;

    let end = (last.end * FRAME + PAD_AFTER).min(samples.len());
    let start = (last.start * FRAME).saturating_sub(PAD_BEFORE);
    let start = start.max(end.saturating_sub(MAX_CLIP_SAMPLES));
    Some(start..end)
}

/// Makes a range the Learner (or a bug) asked for into one the Scanner can cut from `len`
/// samples: inside the buffer, at least 100 ms and at most 15 s. A range that is too long
/// loses its end. `None` when the buffer is too short to hold a clip at all.
pub fn clamp_range(start: usize, end: usize, len: usize) -> Option<Range<usize>> {
    if len < MIN_CLIP_SAMPLES {
        return None;
    }
    let start = start.min(len - MIN_CLIP_SAMPLES);
    let end = end
        .min(len)
        .max(start + MIN_CLIP_SAMPLES)
        .min(start + MAX_CLIP_SAMPLES);
    Some(start..end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    const RATE: usize = SAMPLE_RATE as usize;

    fn seconds(s: f32) -> usize {
        (s * RATE as f32) as usize
    }

    /// Deterministic noise in `-1..1`, so a test never depends on a random seed.
    struct Noise(u32);

    impl Noise {
        fn next(&mut self) -> f32 {
            self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (self.0 >> 8) as f32 / (1 << 23) as f32 - 1.0
        }
    }

    /// A buffer of `length` seconds of background noise at `floor`, with a 220 Hz tone at
    /// `level` laid over each of the (start, end) seconds in `bursts`.
    fn scene(length: f32, floor: f32, level: f32, bursts: &[(f32, f32)]) -> Vec<f32> {
        let mut noise = Noise(7);
        let mut out: Vec<f32> = (0..seconds(length)).map(|_| floor * noise.next()).collect();
        for (from, to) in bursts {
            for n in seconds(*from)..seconds(*to).min(out.len()) {
                out[n] += level * (2.0 * PI * 220.0 * n as f32 / RATE as f32).sin();
            }
        }
        out
    }

    fn secs(range: &Range<usize>) -> (f32, f32) {
        (
            range.start as f32 / RATE as f32,
            range.end as f32 / RATE as f32,
        )
    }

    #[test]
    fn digital_silence_has_no_voice() {
        assert_eq!(detect_voice(&vec![0.0; seconds(30.0)]), None);
    }

    #[test]
    fn an_empty_buffer_has_no_voice() {
        assert_eq!(detect_voice(&[]), None);
    }

    #[test]
    fn faint_hiss_alone_has_no_voice() {
        assert_eq!(detect_voice(&scene(30.0, 0.002, 0.0, &[])), None);
    }

    #[test]
    fn a_burst_in_silence_is_found_with_a_little_margin() {
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(10.0, 12.0)])).unwrap();
        let (from, to) = secs(&range);
        assert!((9.8..=10.0).contains(&from), "from {from}");
        assert!((12.0..=12.3).contains(&to), "to {to}");
    }

    #[test]
    fn the_last_burst_wins() {
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(3.0, 5.0), (20.0, 22.0)])).unwrap();
        let (from, _) = secs(&range);
        assert!((19.8..=20.0).contains(&from), "from {from}");
    }

    #[test]
    fn a_short_pause_inside_a_sentence_does_not_split_it() {
        // A 250 ms pause, under the 300 ms hangover.
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(15.0, 16.0), (16.25, 17.5)])).unwrap();
        let (from, to) = secs(&range);
        assert!(from < 15.0 && from > 14.7, "from {from}");
        assert!(to > 17.5 && to < 17.8, "to {to}");
    }

    #[test]
    fn a_long_pause_ends_the_sentence() {
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(15.0, 16.0), (17.0, 18.0)])).unwrap();
        let (from, _) = secs(&range);
        assert!(from > 16.8, "from {from}");
    }

    #[test]
    fn a_blip_is_not_voice_so_the_earlier_burst_is_chosen() {
        // 100 ms click after a real line.
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(5.0, 7.0), (20.0, 20.1)])).unwrap();
        let (from, to) = secs(&range);
        assert!((4.8..=5.0).contains(&from), "from {from}");
        assert!(to < 7.5, "to {to}");
    }

    #[test]
    fn a_burst_over_a_noise_floor_is_found() {
        // Background noise of amplitude 0.05 (rms 0.03) with a tone of rms 0.2 over it.
        let range = detect_voice(&scene(30.0, 0.05, 0.3, &[(8.0, 11.0)])).unwrap();
        let (from, to) = secs(&range);
        assert!((7.8..=8.0).contains(&from), "from {from}");
        assert!((11.0..=11.3).contains(&to), "to {to}");
    }

    #[test]
    fn steady_sound_with_no_pauses_has_no_voice_to_pick_out() {
        // Music at constant level: nothing rises above the floor it sets.
        assert_eq!(detect_voice(&scene(30.0, 0.0, 0.2, &[(0.0, 30.0)])), None);
    }

    #[test]
    fn a_burst_longer_than_15_seconds_keeps_its_last_15() {
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(2.0, 24.0)])).unwrap();
        assert_eq!(range.len(), MAX_CLIP_SAMPLES);
        let (from, to) = secs(&range);
        assert!((to - 24.2).abs() < 0.05, "to {to}");
        assert!((from - 9.2).abs() < 0.05, "from {from}");
    }

    #[test]
    fn a_burst_cut_off_by_the_end_of_the_buffer_ends_there() {
        let samples = scene(30.0, 0.0, 0.3, &[(27.0, 30.0)]);
        let range = detect_voice(&samples).unwrap();
        assert_eq!(range.end, samples.len());
        let (from, _) = secs(&range);
        assert!((26.8..=27.0).contains(&from), "from {from}");
    }

    #[test]
    fn a_burst_cut_off_by_the_start_of_the_buffer_starts_there() {
        let range = detect_voice(&scene(30.0, 0.0, 0.3, &[(0.0, 2.0)])).unwrap();
        assert_eq!(range.start, 0);
    }

    #[test]
    fn a_short_buffer_works_too() {
        // Just after the Scanner started: 3 seconds, of which the last second is speech.
        let range = detect_voice(&scene(3.0, 0.0, 0.3, &[(2.0, 3.0)])).unwrap();
        assert_eq!(range.end, seconds(3.0));
    }

    #[test]
    fn peaks_follow_the_loudest_sample_of_each_bucket() {
        let mut samples = vec![0.0; 1_000];
        samples[10] = -0.5;
        samples[510] = 0.25;
        let peaks = waveform_peaks(&samples, 10);
        assert_eq!(peaks.len(), 10);
        assert_eq!(peaks[0], 255);
        assert_eq!(peaks[5], 128);
        assert_eq!(peaks[1], 0);
    }

    #[test]
    fn peaks_of_silence_are_all_zero() {
        assert_eq!(waveform_peaks(&vec![0.0; 100], 4), vec![0, 0, 0, 0]);
    }

    #[test]
    fn peaks_of_a_buffer_shorter_than_the_buckets_give_one_each() {
        assert_eq!(waveform_peaks(&[0.5, 1.0, 0.0], 600), vec![128, 255, 0]);
    }

    #[test]
    fn peaks_of_nothing_are_nothing() {
        assert!(waveform_peaks(&[], 600).is_empty());
        assert!(waveform_peaks(&[1.0], 0).is_empty());
    }

    #[test]
    fn the_peak_count_is_what_was_asked_for() {
        let samples = scene(30.0, 0.0, 0.3, &[(5.0, 6.0)]);
        assert_eq!(waveform_peaks(&samples, 600).len(), 600);
    }

    #[test]
    fn a_range_inside_the_limits_is_left_alone() {
        assert_eq!(clamp_range(1_000, 50_000, RATE * 30), Some(1_000..50_000));
    }

    #[test]
    fn a_range_past_the_end_is_pulled_back_in() {
        let len = RATE * 10;
        let range = clamp_range(len - 100, len + 5_000, len).unwrap();
        assert_eq!(range, len - MIN_CLIP_SAMPLES..len);
    }

    #[test]
    fn a_range_over_15_seconds_loses_its_end() {
        let range = clamp_range(RATE, RATE * 29, RATE * 30).unwrap();
        assert_eq!(range, RATE..RATE + MAX_CLIP_SAMPLES);
    }

    #[test]
    fn a_range_that_is_backwards_or_empty_becomes_the_shortest_clip() {
        let len = RATE * 30;
        assert_eq!(
            clamp_range(RATE * 5, RATE * 4, len),
            Some(RATE * 5..RATE * 5 + MIN_CLIP_SAMPLES)
        );
        assert_eq!(
            clamp_range(RATE * 5, RATE * 5, len),
            Some(RATE * 5..RATE * 5 + MIN_CLIP_SAMPLES)
        );
    }

    #[test]
    fn a_buffer_shorter_than_the_shortest_clip_cannot_be_cut() {
        assert_eq!(clamp_range(0, 100, MIN_CLIP_SAMPLES - 1), None);
        assert_eq!(clamp_range(0, 100, 0), None);
    }
}
