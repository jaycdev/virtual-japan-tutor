//! Cutting a Voice Clip: Opus in an Ogg file, mono at 48 kHz (ADR 0019).
//!
//! The encoder is libopus (the `opus` crate, which builds it from source). The packaging is
//! RFC 7845: an `OpusHead` page, an `OpusTags` page, then the audio in 20 ms packets with
//! granule positions counted at 48 kHz, the last page flagged as the end of the stream. The
//! pre-skip in the header is the encoder's own look-ahead, and the last granule position is
//! trimmed to the real end of the sound, so a player (and the server's length check) sees
//! exactly the samples that were cut.

use std::io::Cursor;

use ogg::writing::{PacketWriteEndInfo, PacketWriter};
use opus::{Application, Bitrate, Channels, Encoder};

use super::check::{self, CheckError};
use super::voice::{MAX_CLIP_SAMPLES, SAMPLE_RATE};

/// A speech-sized rate: about 60 KB for the longest clip, a fifth of the cap.
const BITRATE: i32 = 32_000;
/// Opus' own frame, 20 ms: the size of each packet's worth of sound.
const FRAME: usize = SAMPLE_RATE as usize / 50;
/// Packets per Ogg page (one second), so a player can seek in the file.
const PACKETS_PER_PAGE: usize = 50;
/// Every Ogg stream in a file has its own serial; this file has one stream.
const STREAM_SERIAL: u32 = 0x564a_5430;
/// More than any packet of this stream can be.
const MAX_PACKET: usize = 1_275;

#[derive(Debug)]
pub enum ClipError {
    /// There is nothing to encode.
    Empty,
    /// More than 15 seconds were given.
    TooLong,
    /// libopus refused something.
    Encoder(String),
    /// What was made would be refused by the server, which means a bug here.
    Invalid(CheckError),
}

impl std::fmt::Display for ClipError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ClipError::Empty => f.write_str("there is no audio to encode"),
            ClipError::TooLong => f.write_str("the clip is longer than 15 seconds"),
            ClipError::Encoder(why) => write!(f, "the audio encoder failed: {why}"),
            ClipError::Invalid(e) => write!(f, "the encoded clip is not valid: {e}"),
        }
    }
}

impl std::error::Error for ClipError {}

impl From<opus::Error> for ClipError {
    fn from(e: opus::Error) -> Self {
        ClipError::Encoder(e.to_string())
    }
}

/// Encodes `samples` (mono, 48 kHz, -1 to 1) as an Opus-in-Ogg file. The result has passed
/// the same check the server makes.
pub fn encode_voice_clip(samples: &[f32]) -> Result<Vec<u8>, ClipError> {
    if samples.is_empty() {
        return Err(ClipError::Empty);
    }
    if samples.len() > MAX_CLIP_SAMPLES {
        return Err(ClipError::TooLong);
    }

    let mut encoder = Encoder::new(SAMPLE_RATE, Channels::Mono, Application::Voip)?;
    encoder.set_bitrate(Bitrate::Bits(BITRATE))?;
    encoder.set_vbr(true)?;
    let pre_skip = encoder.get_lookahead()?.max(0) as usize;

    let mut writer = PacketWriter::new(Cursor::new(Vec::new()));
    let write = |writer: &mut PacketWriter<'_, Cursor<Vec<u8>>>,
                 packet: Vec<u8>,
                 end: PacketWriteEndInfo,
                 granule: u64| {
        writer
            .write_packet(packet, STREAM_SERIAL, end, granule)
            .map_err(|e| ClipError::Encoder(e.to_string()))
    };
    write(
        &mut writer,
        opus_head(pre_skip as u16),
        PacketWriteEndInfo::EndPage,
        0,
    )?;
    write(&mut writer, opus_tags(), PacketWriteEndInfo::EndPage, 0)?;

    // The decoder's output is the input delayed by the pre-skip, so the packets must carry
    // the input and then enough silence to push the last of it out.
    let total = samples.len() + pre_skip;
    let packets = total.div_ceil(FRAME);
    let mut frame = [0.0_f32; FRAME];
    let mut out = [0_u8; MAX_PACKET];
    for index in 0..packets {
        let from = index * FRAME;
        let chunk = &samples[from.min(samples.len())..(from + FRAME).min(samples.len())];
        frame[..chunk.len()].copy_from_slice(chunk);
        frame[chunk.len()..].fill(0.0);
        let length = encoder.encode_float(&frame, &mut out)?;

        let last = index + 1 == packets;
        // The last page ends where the sound ends, not where the last 20 ms frame does.
        let granule = if last { total } else { (index + 1) * FRAME } as u64;
        let end = if last {
            PacketWriteEndInfo::EndStream
        } else if (index + 1) % PACKETS_PER_PAGE == 0 {
            PacketWriteEndInfo::EndPage
        } else {
            PacketWriteEndInfo::NormalPacket
        };
        write(&mut writer, out[..length].to_vec(), end, granule)?;
    }

    let file = writer.into_inner().into_inner();
    check::check_voice_clip(&file).map_err(ClipError::Invalid)?;
    Ok(file)
}

/// RFC 7845 section 5.1: the identification header.
fn opus_head(pre_skip: u16) -> Vec<u8> {
    let mut head = b"OpusHead".to_vec();
    head.push(1); // version
    head.push(1); // channels
    head.extend_from_slice(&pre_skip.to_le_bytes());
    head.extend_from_slice(&SAMPLE_RATE.to_le_bytes()); // the rate of the original input
    head.extend_from_slice(&0_i16.to_le_bytes()); // output gain
    head.push(0); // channel mapping family 0: mono or stereo
    head
}

/// RFC 7845 section 5.2: the comment header, with a vendor and no comments.
fn opus_tags() -> Vec<u8> {
    let vendor = format!("vjt-scanner, libopus {}", opus::version());
    let mut tags = b"OpusTags".to_vec();
    tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
    tags.extend_from_slice(vendor.as_bytes());
    tags.extend_from_slice(&0_u32.to_le_bytes()); // no user comments
    tags
}

#[cfg(test)]
mod tests {
    use super::super::check::MAX_CLIP_BYTES;
    use super::*;
    use ogg::reading::PacketReader;
    use std::f32::consts::PI;

    const RATE: usize = SAMPLE_RATE as usize;

    fn tone(seconds: f32, hz: f32, level: f32) -> Vec<f32> {
        (0..(seconds * RATE as f32) as usize)
            .map(|n| level * (2.0 * PI * hz * n as f32 / RATE as f32).sin())
            .collect()
    }

    /// Deterministic noise, for a clip that compresses badly.
    fn noise(seconds: f32) -> Vec<f32> {
        let mut state = 12_345_u32;
        (0..(seconds * RATE as f32) as usize)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                ((state >> 8) as f32 / (1 << 23) as f32 - 1.0) * 0.5
            })
            .collect()
    }

    fn read_pages(file: &[u8]) -> Vec<(u8, i64, u32, Vec<u8>)> {
        // (flags, granule, serial, body) per page, read by hand so the test does not trust
        // the writer's own reader.
        let mut pages = Vec::new();
        let mut data = file;
        while !data.is_empty() {
            assert_eq!(&data[..4], b"OggS");
            let segments = data[26] as usize;
            let body_len: usize = data[27..27 + segments].iter().map(|n| *n as usize).sum();
            let end = 27 + segments + body_len;
            pages.push((
                data[5],
                i64::from_le_bytes(data[6..14].try_into().unwrap()),
                u32::from_le_bytes(data[14..18].try_into().unwrap()),
                data[27 + segments..end].to_vec(),
            ));
            data = &data[end..];
        }
        pages
    }

    #[test]
    fn it_refuses_nothing_to_encode_and_too_much() {
        assert!(matches!(encode_voice_clip(&[]), Err(ClipError::Empty)));
        assert!(matches!(
            encode_voice_clip(&vec![0.0; MAX_CLIP_SAMPLES + 1]),
            Err(ClipError::TooLong)
        ));
    }

    #[test]
    fn the_headers_are_correct() {
        let file = encode_voice_clip(&tone(1.0, 440.0, 0.3)).unwrap();
        let pages = read_pages(&file);

        // The first page is the OpusHead alone, beginning the stream, at granule 0.
        let (flags, granule, _, head) = &pages[0];
        assert_eq!(
            flags & 0x02,
            0x02,
            "first page has the beginning-of-stream flag"
        );
        assert_eq!(*granule, 0);
        assert_eq!(&head[..8], b"OpusHead");
        assert_eq!(head[8], 1, "version");
        assert_eq!(head[9], 1, "channels");
        let pre_skip = u16::from_le_bytes([head[10], head[11]]);
        assert!(pre_skip > 0, "the encoder's look-ahead is the pre-skip");
        assert_eq!(u32::from_le_bytes(head[12..16].try_into().unwrap()), 48_000);
        assert_eq!(i16::from_le_bytes([head[16], head[17]]), 0, "output gain");
        assert_eq!(head[18], 0, "channel mapping family");
        assert_eq!(head.len(), 19);

        // The second is the OpusTags alone.
        let (flags, granule, _, tags) = &pages[1];
        assert_eq!(
            flags & 0x03,
            0,
            "a header page after the first is not continued"
        );
        assert_eq!(*granule, 0);
        assert_eq!(&tags[..8], b"OpusTags");
        let vendor_len = u32::from_le_bytes(tags[8..12].try_into().unwrap()) as usize;
        let comments =
            u32::from_le_bytes(tags[12 + vendor_len..16 + vendor_len].try_into().unwrap());
        assert_eq!(comments, 0);
        assert_eq!(tags.len(), 16 + vendor_len);
    }

    #[test]
    fn it_is_one_stream_ending_with_the_end_of_stream_flag() {
        let file = encode_voice_clip(&tone(3.0, 440.0, 0.3)).unwrap();
        let pages = read_pages(&file);
        assert!(pages.len() > 3, "a few seconds make several pages");
        let serial = pages[0].2;
        assert!(pages.iter().all(|p| p.2 == serial));
        let (last, rest) = pages.split_last().unwrap();
        assert_eq!(last.0 & 0x04, 0x04, "the last page ends the stream");
        assert!(rest.iter().all(|p| p.0 & 0x04 == 0));
        assert!(
            rest[1..].iter().all(|p| p.0 & 0x02 == 0),
            "only the first page begins the stream"
        );
    }

    #[test]
    fn granule_positions_only_go_up_and_the_last_gives_the_length() {
        for seconds in [0.1_f32, 0.5, 2.37, 7.0] {
            let samples = tone(seconds, 300.0, 0.3);
            let file = encode_voice_clip(&samples).unwrap();
            let pages = read_pages(&file);
            let granules: Vec<i64> = pages.iter().map(|p| p.1).collect();
            assert!(granules.windows(2).all(|w| w[0] <= w[1]), "{granules:?}");

            let pre_skip = i64::from(u16::from_le_bytes([pages[0].3[10], pages[0].3[11]]));
            let last = *granules.last().unwrap();
            assert_eq!(last - pre_skip, samples.len() as i64, "{seconds} s");
            // The same figure the server works out.
            assert_eq!(check::check_voice_clip(&file), Ok(samples.len() as i64));
        }
    }

    #[test]
    fn the_longest_clip_fits_the_length_and_size_caps() {
        // Noise is the worst case for size.
        let file = encode_voice_clip(&noise(15.0)).unwrap();
        assert!(file.len() <= MAX_CLIP_BYTES, "{} bytes", file.len());
        assert_eq!(
            check::check_voice_clip(&file),
            Ok(MAX_CLIP_SAMPLES as i64),
            "exactly 15 s plays exactly 15 s"
        );
    }

    #[test]
    fn speech_sized_audio_is_small() {
        let file = encode_voice_clip(&tone(15.0, 200.0, 0.3)).unwrap();
        assert!(file.len() < 80_000, "{} bytes", file.len());
    }

    #[test]
    fn a_clip_decodes_back_to_what_was_put_in() {
        let samples = tone(2.0, 1_000.0, 0.4);
        let file = encode_voice_clip(&samples).unwrap();

        let mut reader = PacketReader::new(Cursor::new(file));
        let head = reader.read_packet().unwrap().unwrap();
        let pre_skip = u16::from_le_bytes([head.data[10], head.data[11]]) as usize;
        let _tags = reader.read_packet().unwrap().unwrap();
        let mut decoder = opus::Decoder::new(SAMPLE_RATE, Channels::Mono).unwrap();
        let mut decoded = Vec::new();
        let mut last_granule = 0;
        let mut buffer = vec![0.0_f32; FRAME * 6];
        while let Some(packet) = reader.read_packet().unwrap() {
            let n = decoder
                .decode_float(&packet.data, &mut buffer, false)
                .unwrap();
            decoded.extend_from_slice(&buffer[..n]);
            last_granule = packet.absgp_page() as usize;
        }
        // What a player plays: skip the pre-skip, stop at the last granule position.
        let played = &decoded[pre_skip..last_granule.min(decoded.len())];
        assert_eq!(played.len(), samples.len());

        // The tone survives at about its level (lossy coding changes samples, not energy).
        let rms = |s: &[f32]| (s.iter().map(|x| x * x).sum::<f32>() / s.len() as f32).sqrt();
        let want = rms(&samples[RATE / 4..RATE]);
        let got = rms(&played[RATE / 4..RATE]);
        assert!((got - want).abs() / want < 0.1, "rms {got} vs {want}");

        // And at its pitch: a 1 kHz tone crosses zero 2000 times a second.
        let crossings = played[RATE / 4..RATE / 4 + RATE]
            .windows(2)
            .filter(|w| (w[0] < 0.0) != (w[1] < 0.0))
            .count();
        assert!(
            (1_950..=2_050).contains(&crossings),
            "{crossings} crossings"
        );
    }

    #[test]
    fn the_shortest_clips_encode() {
        for len in [1, 100, 959, 960, 961, 4_800] {
            let file = encode_voice_clip(&tone(0.2, 440.0, 0.3)[..len.min(9_600)]).unwrap();
            assert_eq!(check::check_voice_clip(&file), Ok(len as i64));
        }
    }

    #[test]
    fn silence_encodes_too() {
        let file = encode_voice_clip(&vec![0.0; RATE]).unwrap();
        assert_eq!(check::check_voice_clip(&file), Ok(RATE as i64));
    }

    #[test]
    fn a_clip_of_hand_picked_lengths_passes_the_servers_check() {
        for seconds in [0.1_f32, 1.0, 5.5, 14.99, 15.0] {
            let file = encode_voice_clip(&noise(seconds)).unwrap();
            assert!(check::check_voice_clip(&file).is_ok(), "{seconds} s");
        }
    }
}
