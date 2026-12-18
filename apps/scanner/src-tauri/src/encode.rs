//! Turning captured pixels into the two pictures the server takes: a PNG of the box for OCR
//! and a lossy WebP of the whole window for the Snapshot (ADR 0019 and 0020).
//!
//! The size rules (downscaling and stepping the WebP quality down until the file fits) are
//! pure functions with the encoder passed in, so they are tested without encoding anything.

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::imageops::{self, FilterType as ResizeFilter};
use image::{ExtendedColorType, ImageEncoder, RgbaImage};

/// The widest a Snapshot may be (the server refuses wider).
pub const SNAPSHOT_MAX_WIDTH: u32 = 1280;
/// A Snapshot must stay under this many bytes. The server's limit is 1 MiB; this leaves room.
pub const SNAPSHOT_MAX_BYTES: usize = 1_000_000;
/// The OCR endpoint takes at most 4 MiB; stay under 4 MB.
pub const OCR_MAX_BYTES: usize = 4_000_000;

/// WebP qualities tried in order, best first. 80 is visually clean for a game frame;
/// 30 is the floor before the picture is made smaller instead.
pub const WEBP_QUALITY_STEPS: [f32; 6] = [80.0, 70.0, 60.0, 50.0, 40.0, 30.0];

/// How much smaller the picture is made each time even the lowest quality is too big.
const SHRINK_FACTOR: f64 = 0.8;
/// How many times it may shrink before giving up.
const MAX_SHRINKS: u32 = 6;

#[derive(Debug, PartialEq, Eq)]
pub enum EncodeError {
    /// The picture has no pixels, or its buffer does not match its size.
    BadImage,
    /// Nothing the encoder produced fit under the cap, even after shrinking.
    TooLarge,
    /// The encoder itself failed.
    Encoder(String),
}

impl std::fmt::Display for EncodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EncodeError::BadImage => write!(f, "the captured picture is empty"),
            EncodeError::TooLarge => write!(f, "the picture does not fit the server's size limit"),
            EncodeError::Encoder(e) => write!(f, "could not encode the picture: {e}"),
        }
    }
}

impl std::error::Error for EncodeError {}

/// The size a picture of `width` x `height` becomes when it may be at most `max_width` wide:
/// the same aspect ratio, never upscaled, never below one pixel.
pub fn downscale_size(width: u32, height: u32, max_width: u32) -> (u32, u32) {
    if width == 0 || height == 0 || max_width == 0 || width <= max_width {
        return (width, height);
    }
    let h = (f64::from(height) * f64::from(max_width) / f64::from(width)).round() as u32;
    (max_width, h.max(1))
}

/// Tries each quality in `steps` (best first) and returns the first encoding that is at most
/// `cap` bytes, with the quality that made it. `Ok(None)` means none of them fit.
pub fn step_quality<E>(
    steps: &[f32],
    cap: usize,
    mut encode: impl FnMut(f32) -> Result<Vec<u8>, E>,
) -> Result<Option<(f32, Vec<u8>)>, E> {
    for &quality in steps {
        let bytes = encode(quality)?;
        if bytes.len() <= cap {
            return Ok(Some((quality, bytes)));
        }
    }
    Ok(None)
}

/// The widths to try for a picture that starts `start` wide: the start, then each a fifth
/// smaller, at most `MAX_SHRINKS` more, never below 16 pixels.
fn shrink_widths(start: u32) -> impl Iterator<Item = u32> {
    (0..=MAX_SHRINKS)
        .map(move |n| (f64::from(start) * SHRINK_FACTOR.powi(n as i32)).round() as u32)
        .take_while(move |w| *w >= 16 || *w == start)
}

/// A Snapshot ready to upload.
#[derive(Debug)]
pub struct EncodedSnapshot {
    pub webp: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// The WebP quality that fit under the cap. Not sent anywhere; the tests pin it.
    #[allow(dead_code)]
    pub quality: f32,
}

fn rgba_image(rgba: Vec<u8>, width: u32, height: u32) -> Result<RgbaImage, EncodeError> {
    if width == 0 || height == 0 {
        return Err(EncodeError::BadImage);
    }
    RgbaImage::from_raw(width, height, rgba).ok_or(EncodeError::BadImage)
}

fn resized(img: &RgbaImage, width: u32) -> RgbaImage {
    if width == img.width() {
        return img.clone();
    }
    let (w, h) = downscale_size(img.width(), img.height(), width);
    // Triangle is the cheap, clean choice for shrinking a whole screen.
    imageops::resize(img, w, h, ResizeFilter::Triangle)
}

fn webp_bytes(img: &RgbaImage, quality: f32) -> Vec<u8> {
    // A frame may carry transparency from the compositor; the Snapshot is a picture of the
    // window, so flatten it. An opaque WebP is also smaller.
    let mut opaque = img.clone();
    for px in opaque.pixels_mut() {
        px.0[3] = 255;
    }
    webp::Encoder::from_rgba(opaque.as_raw(), opaque.width(), opaque.height())
        .encode(quality)
        .to_vec()
}

/// Downscales to at most [`SNAPSHOT_MAX_WIDTH`] and encodes lossy WebP under
/// [`SNAPSHOT_MAX_BYTES`]: quality steps down first, then the picture shrinks if it must.
pub fn encode_snapshot(
    rgba: Vec<u8>,
    width: u32,
    height: u32,
) -> Result<EncodedSnapshot, EncodeError> {
    let source = rgba_image(rgba, width, height)?;
    let (first_w, _) = downscale_size(width, height, SNAPSHOT_MAX_WIDTH);
    for w in shrink_widths(first_w) {
        let img = resized(&source, w);
        let fitted: Result<_, EncodeError> =
            step_quality(&WEBP_QUALITY_STEPS, SNAPSHOT_MAX_BYTES, |q| {
                Ok(webp_bytes(&img, q))
            });
        if let Some((quality, webp)) = fitted? {
            return Ok(EncodedSnapshot {
                webp,
                width: img.width(),
                height: img.height(),
                quality,
            });
        }
    }
    Err(EncodeError::TooLarge)
}

/// Encodes the box as PNG for OCR. Text must stay crisp, so PNG is lossless; a box so large
/// it passes [`OCR_MAX_BYTES`] is shrunk until it fits.
pub fn encode_ocr_png(rgba: Vec<u8>, width: u32, height: u32) -> Result<Vec<u8>, EncodeError> {
    let source = rgba_image(rgba, width, height)?;
    for w in shrink_widths(width) {
        let img = resized(&source, w);
        let mut out = Vec::new();
        PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Adaptive)
            .write_image(
                img.as_raw(),
                img.width(),
                img.height(),
                ExtendedColorType::Rgba8,
            )
            .map_err(|e| EncodeError::Encoder(e.to_string()))?;
        if out.len() <= OCR_MAX_BYTES {
            return Ok(out);
        }
    }
    Err(EncodeError::TooLarge)
}

/// Cuts `rect` (relative to the picture's top-left corner) out of an RGBA buffer. The rectangle
/// must lie inside the picture.
pub fn crop_rgba(
    rgba: &[u8],
    width: u32,
    height: u32,
    x: u32,
    y: u32,
    w: u32,
    h: u32,
) -> Option<Vec<u8>> {
    if w == 0 || h == 0 || x.checked_add(w)? > width || y.checked_add(h)? > height {
        return None;
    }
    if rgba.len() != width as usize * height as usize * 4 {
        return None;
    }
    let mut out = Vec::with_capacity(w as usize * h as usize * 4);
    for row in y..y + h {
        let start = (row as usize * width as usize + x as usize) * 4;
        out.extend_from_slice(&rgba[start..start + w as usize * 4]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn downscale_keeps_the_aspect_ratio_and_never_upscales() {
        assert_eq!(downscale_size(1920, 1080, 1280), (1280, 720));
        assert_eq!(downscale_size(3840, 2160, 1280), (1280, 720));
        assert_eq!(downscale_size(1280, 720, 1280), (1280, 720));
        assert_eq!(downscale_size(800, 600, 1280), (800, 600));
        assert_eq!(downscale_size(2560, 1080, 1280), (1280, 540));
    }

    #[test]
    fn downscale_handles_extreme_and_empty_sizes() {
        assert_eq!(
            downscale_size(5000, 1, 1280),
            (1280, 1),
            "never below one pixel"
        );
        assert_eq!(downscale_size(0, 100, 1280), (0, 100));
        assert_eq!(downscale_size(100, 0, 1280), (100, 0));
        assert_eq!(downscale_size(100, 100, 0), (100, 100));
        assert_eq!(downscale_size(1281, 1000, 1280), (1280, 999));
    }

    #[test]
    fn quality_steps_down_until_the_file_fits() {
        let tried = RefCell::new(Vec::new());
        let result = step_quality(&[80.0, 70.0, 60.0], 1000, |q| {
            tried.borrow_mut().push(q);
            // Smaller files at lower quality.
            Ok::<_, ()>(vec![0u8; (q as usize) * 15])
        })
        .unwrap();
        // 80 -> 1200 bytes (too big), 70 -> 1050 (too big), 60 -> 900 (fits).
        assert_eq!(result.map(|(q, b)| (q, b.len())), Some((60.0, 900)));
        assert_eq!(*tried.borrow(), vec![80.0, 70.0, 60.0]);
    }

    #[test]
    fn the_best_quality_that_fits_is_kept_without_trying_lower() {
        let tried = RefCell::new(0);
        let result = step_quality(&[80.0, 70.0], 1000, |_| {
            *tried.borrow_mut() += 1;
            Ok::<_, ()>(vec![0u8; 10])
        })
        .unwrap();
        assert_eq!(result.map(|(q, _)| q), Some(80.0));
        assert_eq!(*tried.borrow(), 1);
    }

    #[test]
    fn nothing_fitting_is_none_and_encoder_errors_propagate() {
        let none = step_quality(&[80.0, 70.0], 10, |_| Ok::<_, ()>(vec![0u8; 11])).unwrap();
        assert!(none.is_none());
        let err = step_quality(&[80.0], 10, |_| Err::<Vec<u8>, _>("boom"));
        assert_eq!(err, Err("boom"));
    }

    #[test]
    fn shrinking_widths_get_a_fifth_smaller_each_time() {
        let widths: Vec<u32> = shrink_widths(1000).collect();
        assert_eq!(widths, vec![1000, 800, 640, 512, 410, 328, 262]);
        assert_eq!(shrink_widths(10).collect::<Vec<_>>(), vec![10]);
    }

    fn noisy(width: u32, height: u32) -> Vec<u8> {
        // Deterministic noise, so lossy encoders cannot shrink it much.
        let mut state: u32 = 0x1234_5678;
        (0..width * height * 4)
            .map(|_| {
                state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (state >> 24) as u8
            })
            .collect()
    }

    #[test]
    fn a_wide_picture_becomes_a_webp_at_most_1280_wide_and_under_the_cap() {
        let width = 2000;
        let height = 600;
        let snap = encode_snapshot(noisy(width, height), width, height).unwrap();
        assert!(snap.width <= SNAPSHOT_MAX_WIDTH);
        assert!(snap.webp.len() <= SNAPSHOT_MAX_BYTES);
        assert_eq!(&snap.webp[0..4], b"RIFF");
        assert_eq!(&snap.webp[8..12], b"WEBP");
        // The ratio survives (2000:600 = 1280:384).
        assert_eq!((snap.width, snap.height), (1280, 384));
    }

    #[test]
    fn a_small_flat_picture_keeps_its_size_at_the_best_quality() {
        let rgba = vec![200u8; 64 * 48 * 4];
        let snap = encode_snapshot(rgba, 64, 48).unwrap();
        assert_eq!((snap.width, snap.height), (64, 48));
        assert_eq!(snap.quality, 80.0);
    }

    #[test]
    fn an_empty_picture_is_refused() {
        assert_eq!(
            encode_snapshot(Vec::new(), 0, 10).unwrap_err(),
            EncodeError::BadImage
        );
        assert_eq!(
            encode_snapshot(vec![0; 7], 2, 2).unwrap_err(),
            EncodeError::BadImage
        );
        assert_eq!(
            encode_ocr_png(Vec::new(), 0, 0).unwrap_err(),
            EncodeError::BadImage
        );
    }

    #[test]
    fn the_ocr_box_is_a_png() {
        let png = encode_ocr_png(vec![255u8; 40 * 20 * 4], 40, 20).unwrap();
        assert_eq!(
            &png[0..8],
            &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]
        );
        assert!(png.len() <= OCR_MAX_BYTES);
    }

    #[test]
    fn cropping_copies_the_right_pixels() {
        // 4 x 3 picture whose pixel value is its index.
        let rgba: Vec<u8> = (0..12u8).flat_map(|i| [i, i, i, 255]).collect();
        let out = crop_rgba(&rgba, 4, 3, 1, 1, 2, 2).unwrap();
        let firsts: Vec<u8> = out.chunks(4).map(|p| p[0]).collect();
        assert_eq!(firsts, vec![5, 6, 9, 10]);
    }

    #[test]
    fn cropping_outside_the_picture_is_none() {
        let rgba = vec![0u8; 4 * 3 * 4];
        assert!(crop_rgba(&rgba, 4, 3, 3, 0, 2, 1).is_none());
        assert!(crop_rgba(&rgba, 4, 3, 0, 2, 1, 2).is_none());
        assert!(crop_rgba(&rgba, 4, 3, 0, 0, 0, 1).is_none());
        assert!(crop_rgba(&rgba[..10], 4, 3, 0, 0, 1, 1).is_none());
    }
}
