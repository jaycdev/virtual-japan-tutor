//! Streaming sample-rate conversion to the buffer's 48 kHz.
//!
//! A windowed-sinc interpolator: each output sample is a weighted sum of the input samples
//! around its position, with the weights read from a table built once for the rate pair. When
//! the input rate is higher than the output's, the sinc is stretched so frequencies the output
//! cannot hold are cut instead of folded back as noise. The state between calls is the tail of
//! the input, so a stream can be fed in packets of any size and gives the same samples as one
//! long call.

use std::f64::consts::PI;

/// Fractional positions the table holds a row for. The nearest row is used, which puts the
/// position within 1/1024 of an input sample: far below what a Voice Clip can show.
const PHASES: usize = 512;
/// Input samples each side of the centre the kernel reaches at the output's own rate.
const HALF_WIDTH: usize = 16;
/// A little under the Nyquist frequency, so the window's transition band stays inside it.
const CUTOFF: f64 = 0.95;

pub struct Resampler {
    /// Input samples per output sample.
    step: f64,
    /// `half` input samples each side are summed for one output sample.
    half: usize,
    /// `PHASES` rows of `2 * half` weights, each row summing to one.
    table: Vec<f32>,
    /// The tail of the input that is still needed, plus what has just been added.
    pending: Vec<f32>,
    /// How many output samples have been made, and how many input samples have been dropped
    /// from the front of `pending`. The next output is centred at `produced * step` input
    /// samples from the start of the stream, found afresh each time so that no rounding
    /// builds up, and so that packet sizes cannot change the result.
    produced: u64,
    dropped: usize,
    passthrough: bool,
}

impl Resampler {
    pub fn new(input_rate: u32, output_rate: u32) -> Self {
        assert!(input_rate > 0 && output_rate > 0);
        let passthrough = input_rate == output_rate;
        let step = f64::from(input_rate) / f64::from(output_rate);
        // Downsampling stretches the kernel to keep its shape at the lower cutoff.
        let scale = (1.0 / step).min(1.0);
        let cutoff = CUTOFF * scale;
        let half = if passthrough {
            1
        } else {
            (HALF_WIDTH as f64 / scale).ceil() as usize
        };
        let width = 2 * half;
        let mut table = vec![0.0_f32; if passthrough { 0 } else { PHASES * width }];
        if !passthrough {
            for phase in 0..PHASES {
                let fraction = phase as f64 / PHASES as f64;
                let row = &mut table[phase * width..(phase + 1) * width];
                let mut sum = 0.0;
                for (tap, weight) in row.iter_mut().enumerate() {
                    // Distance from the output position to this input sample.
                    let t = (tap as f64 - (half as f64 - 1.0)) - fraction;
                    let w = cutoff * sinc(cutoff * t) * blackman(t, half as f64);
                    *weight = w as f32;
                    sum += w;
                }
                for weight in row.iter_mut() {
                    *weight = (f64::from(*weight) / sum) as f32;
                }
            }
        }
        Self {
            step,
            half,
            table,
            // Silence before the first sample, so the first outputs have their history.
            pending: vec![0.0; half - 1],
            produced: 0,
            dropped: 0,
            passthrough,
        }
    }

    /// Converts `input`, appending the samples that can be finished to `out`. The rest waits
    /// for the next call.
    pub fn process(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if self.passthrough {
            out.extend_from_slice(input);
            return;
        }
        self.pending.extend_from_slice(input);
        let width = 2 * self.half;
        loop {
            // `half - 1` samples of leading silence put the stream's first sample at that index.
            let position =
                self.produced as f64 * self.step + (self.half - 1) as f64 - self.dropped as f64;
            let centre = position.floor();
            // The kernel reaches `half - 1` samples before the centre and `half` after it.
            if centre as usize + self.half >= self.pending.len() {
                break;
            }
            let phase = (((position - centre) * PHASES as f64).round() as usize).min(PHASES - 1);
            let first = centre as usize + 1 - self.half;
            let window = &self.pending[first..first + width];
            let row = &self.table[phase * width..(phase + 1) * width];
            let mut sum = 0.0_f32;
            for (sample, weight) in window.iter().zip(row) {
                sum += sample * weight;
            }
            out.push(sum);
            self.produced += 1;
        }
        // Drop what no later output can reach.
        let next = self.produced as f64 * self.step + (self.half - 1) as f64 - self.dropped as f64;
        let keep_from = (next.floor() as usize + 1).saturating_sub(self.half);
        if keep_from > 0 {
            self.pending.drain(..keep_from);
            self.dropped += keep_from;
        }
    }
}

fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-12 {
        1.0
    } else {
        (PI * x).sin() / (PI * x)
    }
}

/// A Blackman window over `[-half, half]`, zero outside it.
fn blackman(t: f64, half: f64) -> f64 {
    if t.abs() >= half {
        return 0.0;
    }
    let x = (t + half) / (2.0 * half);
    0.42 - 0.5 * (2.0 * PI * x).cos() + 0.08 * (4.0 * PI * x).cos()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(rate: u32, hz: f64, seconds: f64, amplitude: f32) -> Vec<f32> {
        (0..(f64::from(rate) * seconds) as usize)
            .map(|n| amplitude * (2.0 * PI * hz * n as f64 / f64::from(rate)).sin() as f32)
            .collect()
    }

    fn rms(samples: &[f32]) -> f32 {
        (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
    }

    fn convert(input: &[f32], from: u32, to: u32, chunk: usize) -> Vec<f32> {
        let mut resampler = Resampler::new(from, to);
        let mut out = Vec::new();
        for piece in input.chunks(chunk) {
            resampler.process(piece, &mut out);
        }
        out
    }

    #[test]
    fn the_same_rate_passes_through() {
        let input = sine(48_000, 440.0, 0.1, 0.5);
        assert_eq!(convert(&input, 48_000, 48_000, 100), input);
    }

    #[test]
    fn the_length_follows_the_ratio() {
        for (from, to) in [
            (44_100, 48_000),
            (96_000, 48_000),
            (16_000, 48_000),
            (32_000, 48_000),
        ] {
            let input = sine(from, 300.0, 2.0, 0.5);
            let out = convert(&input, from, to, 480);
            let expected = input.len() as f64 * f64::from(to) / f64::from(from);
            assert!(
                // The last few input samples wait for the ones after them.
                (out.len() as f64 - expected).abs() <= 64.0,
                "{from} to {to}: {} vs {expected}",
                out.len()
            );
        }
    }

    #[test]
    fn a_tone_keeps_its_pitch_and_level_going_up() {
        let out = convert(&sine(44_100, 1_000.0, 1.0, 0.5), 44_100, 48_000, 441);
        // Compare with the same tone made directly at 48 kHz, away from the edges.
        let wanted = sine(48_000, 1_000.0, 1.0, 0.5);
        let mid = 4_000..40_000;
        let worst = out[mid.clone()]
            .iter()
            .zip(&wanted[mid])
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        assert!(worst < 0.01, "worst error {worst}");
    }

    #[test]
    fn a_tone_keeps_its_level_coming_down() {
        let out = convert(&sine(96_000, 2_000.0, 1.0, 0.5), 96_000, 48_000, 960);
        let level = rms(&out[2_000..40_000]);
        assert!((level - 0.5 / 2.0_f32.sqrt()).abs() < 0.01, "rms {level}");
    }

    #[test]
    fn what_the_output_cannot_hold_is_removed_not_folded_back() {
        // 30 kHz is above 48 kHz's limit of 24 kHz; folded back it would sound at 18 kHz.
        let out = convert(&sine(96_000, 30_000.0, 1.0, 0.5), 96_000, 48_000, 960);
        let level = rms(&out[2_000..40_000]);
        assert!(level < 0.01, "rms {level}");
    }

    #[test]
    fn packet_size_does_not_change_the_result() {
        let input = sine(44_100, 700.0, 0.5, 0.5);
        let whole = convert(&input, 44_100, 48_000, input.len());
        for chunk in [1, 7, 441, 1_000] {
            assert_eq!(
                convert(&input, 44_100, 48_000, chunk),
                whole,
                "chunk {chunk}"
            );
        }
    }

    #[test]
    fn silence_stays_silent() {
        let out = convert(&vec![0.0; 4_410], 44_100, 48_000, 441);
        assert!(out.iter().all(|s| *s == 0.0));
    }

    #[test]
    fn memory_held_between_calls_stays_small() {
        let mut resampler = Resampler::new(44_100, 48_000);
        let mut out = Vec::new();
        for _ in 0..1_000 {
            out.clear();
            resampler.process(&[0.1; 441], &mut out);
        }
        assert!(resampler.pending.len() < 200, "{}", resampler.pending.len());
    }
}
