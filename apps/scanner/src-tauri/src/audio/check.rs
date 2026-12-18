//! A Rust mirror of the server's Voice Clip check (`apps/server/internal/mining/media.go`,
//! ADR 0019). The server only checks and refuses, never re-encodes, so what the Scanner
//! uploads has to pass: [`check_voice_clip`] asks the same questions, of the same bytes,
//! before the clip leaves the Scanner. Keep the two in step.
//!
//! It reads the Ogg pages and never decodes the audio: the first packet must be an `OpusHead`,
//! the file must be one logical stream (no chaining), and the length is the last granule
//! position that ends a packet, less the pre-skip, counted at 48 kHz (RFC 7845).

use super::voice::MAX_CLIP_SAMPLES;

/// The size cap: 300 KB.
pub const MAX_CLIP_BYTES: usize = 300 << 10;

/// Why the server would refuse a clip.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CheckError {
    NotOpus,
    TooLong,
    TooLarge,
}

impl std::fmt::Display for CheckError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            CheckError::NotOpus => "the clip is not Opus audio in an Ogg file",
            CheckError::TooLong => "the clip is longer than 15 seconds",
            CheckError::TooLarge => "the clip is larger than 300 KB",
        })
    }
}

impl std::error::Error for CheckError {}

/// Checks `data` as the server does and returns how many samples it plays.
pub fn check_voice_clip(data: &[u8]) -> Result<i64, CheckError> {
    if data.len() > MAX_CLIP_BYTES {
        return Err(CheckError::TooLarge);
    }
    let samples = opus_samples(data).ok_or(CheckError::NotOpus)?;
    if samples > MAX_CLIP_SAMPLES as i64 {
        return Err(CheckError::TooLong);
    }
    Ok(samples)
}

/// The fixed part of an Ogg page header, before its segment table.
const OGG_HEADER_LEN: usize = 27;

fn opus_samples(mut data: &[u8]) -> Option<i64> {
    let mut pre_skip: i64 = 0;
    let mut granule = 0_i64;
    let mut have_granule = false;
    let mut serial = 0_u32;
    let mut first = true;
    while !data.is_empty() {
        if data.len() < OGG_HEADER_LEN || &data[..4] != b"OggS" || data[4] != 0 {
            return None;
        }
        let segments = data[26] as usize;
        if data.len() < OGG_HEADER_LEN + segments {
            return None;
        }
        let size = OGG_HEADER_LEN
            + segments
            + data[OGG_HEADER_LEN..OGG_HEADER_LEN + segments]
                .iter()
                .map(|n| *n as usize)
                .sum::<usize>();
        if data.len() < size {
            return None;
        }
        let body = &data[OGG_HEADER_LEN + segments..size];
        let page_serial = u32::from_le_bytes(data[14..18].try_into().unwrap());
        if first {
            serial = page_serial;
        } else if page_serial != serial || data[5] & 0x02 != 0 {
            return None; // a chained stream: the length would be of the wrong one
        }
        if first {
            // OpusHead: magic, version, channels, pre-skip (16 bits), then the rate, gain and
            // channel mapping.
            if body.len() < 19 || &body[..8] != b"OpusHead" {
                return None;
            }
            pre_skip = i64::from(u16::from_le_bytes([body[10], body[11]]));
        }
        if !first && data[5] & 0x01 == 0 && body.starts_with(b"OpusHead") {
            return None; // a second stream begun without its own serial number
        }
        // A granule position of -1 means no packet ends on this page; below that is nonsense.
        let g = i64::from_le_bytes(data[6..14].try_into().unwrap());
        if g < -1 {
            return None;
        }
        if g != -1 {
            granule = g;
            have_granule = true;
        }
        data = &data[size..];
        first = false;
    }
    if !have_granule {
        return None;
    }
    Some((granule - pre_skip).max(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A page of one packet, with the checksum left zero (the server does not verify it).
    fn page(flags: u8, granule: i64, serial: u32, body: &[u8]) -> Vec<u8> {
        assert!(body.len() < 255);
        let mut out = b"OggS".to_vec();
        out.push(0);
        out.push(flags);
        out.extend_from_slice(&granule.to_le_bytes());
        out.extend_from_slice(&serial.to_le_bytes());
        out.extend_from_slice(&0_u32.to_le_bytes());
        out.extend_from_slice(&0_u32.to_le_bytes());
        out.push(1);
        out.push(body.len() as u8);
        out.extend_from_slice(body);
        out
    }

    fn opus_head(pre_skip: u16) -> Vec<u8> {
        let mut head = b"OpusHead".to_vec();
        head.push(1);
        head.push(1);
        head.extend_from_slice(&pre_skip.to_le_bytes());
        head.extend_from_slice(&48_000_u32.to_le_bytes());
        head.extend_from_slice(&0_i16.to_le_bytes());
        head.push(0);
        head
    }

    fn clip(pre_skip: u16, granule: i64) -> Vec<u8> {
        let mut out = page(0x02, 0, 1, &opus_head(pre_skip));
        out.extend(page(0x04, granule, 1, b"audio"));
        out
    }

    #[test]
    fn a_plain_clip_plays_its_granule_less_the_pre_skip() {
        assert_eq!(check_voice_clip(&clip(312, 312 + 96_000)), Ok(96_000));
    }

    #[test]
    fn exactly_15_seconds_passes_and_a_sample_more_does_not() {
        assert_eq!(check_voice_clip(&clip(312, 312 + 720_000)), Ok(720_000));
        assert_eq!(
            check_voice_clip(&clip(312, 312 + 720_001)),
            Err(CheckError::TooLong)
        );
    }

    #[test]
    fn a_page_without_a_finished_packet_does_not_count() {
        let mut data = clip(0, 48_000);
        data.extend(page(0x00, -1, 1, b"more"));
        assert_eq!(check_voice_clip(&data), Ok(48_000));
    }

    #[test]
    fn only_pages_with_no_granule_at_all_is_not_a_clip() {
        let data = page(0x02, -1, 1, &opus_head(0));
        assert_eq!(check_voice_clip(&data), Err(CheckError::NotOpus));
    }

    #[test]
    fn a_granule_below_minus_one_is_not_a_clip() {
        assert_eq!(check_voice_clip(&clip(0, -2)), Err(CheckError::NotOpus));
    }

    #[test]
    fn the_first_packet_must_be_an_opus_head() {
        let mut data = page(0x02, 0, 1, b"vorbis-ish header with enough bytes");
        data.extend(page(0x04, 100, 1, b"audio"));
        assert_eq!(check_voice_clip(&data), Err(CheckError::NotOpus));
    }

    #[test]
    fn a_second_logical_stream_is_refused() {
        let mut data = clip(0, 48_000);
        data.extend(page(0x02, 0, 2, &opus_head(0)));
        data.extend(page(0x04, 48_000, 2, b"audio"));
        assert_eq!(check_voice_clip(&data), Err(CheckError::NotOpus));
    }

    #[test]
    fn a_page_of_another_serial_is_refused() {
        let mut data = clip(0, 48_000);
        data.extend(page(0x00, 96_000, 9, b"audio"));
        assert_eq!(check_voice_clip(&data), Err(CheckError::NotOpus));
    }

    #[test]
    fn a_repeated_opus_head_is_refused() {
        let mut data = clip(0, 48_000);
        data.extend(page(0x00, 96_000, 1, &opus_head(0)));
        assert_eq!(check_voice_clip(&data), Err(CheckError::NotOpus));
    }

    #[test]
    fn truncated_or_trailing_bytes_are_refused() {
        let data = clip(0, 48_000);
        assert_eq!(
            check_voice_clip(&data[..data.len() - 1]),
            Err(CheckError::NotOpus)
        );
        let mut trailing = data.clone();
        trailing.push(0);
        assert_eq!(check_voice_clip(&trailing), Err(CheckError::NotOpus));
    }

    #[test]
    fn something_that_is_not_ogg_is_refused() {
        assert_eq!(check_voice_clip(b""), Err(CheckError::NotOpus));
        assert_eq!(check_voice_clip(b"RIFF....WAVE"), Err(CheckError::NotOpus));
    }

    #[test]
    fn the_size_is_checked_before_the_content() {
        assert_eq!(
            check_voice_clip(&vec![0; MAX_CLIP_BYTES + 1]),
            Err(CheckError::TooLarge)
        );
    }
}
