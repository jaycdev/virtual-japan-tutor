//! Pixel geometry shared by the overlay, the capture and the window picker.
//!
//! Everything here is in physical screen pixels on the virtual desktop, so a monitor to the
//! left of or above the primary one has a negative origin. The overlay's webview works in
//! CSS pixels instead; [`css_box_to_physical`] is the one place the two meet.

use serde::{Deserialize, Serialize};

/// A point in physical virtual-desktop pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

/// A rectangle in physical virtual-desktop pixels. `x` and `y` are the top-left corner.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Rect {
    pub const fn new(x: i32, y: i32, width: u32, height: u32) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    /// The first column to the right of the rectangle (exclusive bound).
    pub fn right(&self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    /// The first row below the rectangle (exclusive bound).
    pub fn bottom(&self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }

    pub fn is_empty(&self) -> bool {
        self.width == 0 || self.height == 0
    }

    pub fn contains(&self, p: Point) -> bool {
        !self.is_empty()
            && i64::from(p.x) >= i64::from(self.x)
            && i64::from(p.x) < self.right()
            && i64::from(p.y) >= i64::from(self.y)
            && i64::from(p.y) < self.bottom()
    }

    /// The pixel at the middle of the rectangle (rounded down).
    pub fn center(&self) -> Point {
        Point {
            x: (i64::from(self.x) + i64::from(self.width / 2)) as i32,
            y: (i64::from(self.y) + i64::from(self.height / 2)) as i32,
        }
    }

    /// The overlap of two rectangles, or `None` when they do not share a pixel.
    pub fn intersect(&self, other: &Rect) -> Option<Rect> {
        let left = i64::from(self.x).max(i64::from(other.x));
        let top = i64::from(self.y).max(i64::from(other.y));
        let right = self.right().min(other.right());
        let bottom = self.bottom().min(other.bottom());
        if right <= left || bottom <= top {
            return None;
        }
        Some(Rect {
            x: left as i32,
            y: top as i32,
            width: (right - left) as u32,
            height: (bottom - top) as u32,
        })
    }

    /// This rectangle's position relative to `origin`'s top-left corner.
    pub fn relative_to(&self, origin: &Rect) -> Rect {
        Rect {
            x: self.x - origin.x,
            y: self.y - origin.y,
            ..*self
        }
    }
}

/// One display, as the overlay needs to know it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MonitorInfo {
    pub bounds: Rect,
    /// The display's scale factor (1.0 = 96 dpi). Kept for diagnostics: the maths below uses
    /// the real window size, which stays right when a fractional scale rounds.
    pub scale_factor: f64,
}

/// The index of the monitor that holds `point`. A point outside every monitor (the cursor
/// can rest in a gap between displays of different heights) falls to the nearest one.
pub fn monitor_at(point: Point, monitors: &[MonitorInfo]) -> Option<usize> {
    if let Some(i) = monitors.iter().position(|m| m.bounds.contains(point)) {
        return Some(i);
    }
    monitors
        .iter()
        .enumerate()
        .filter(|(_, m)| !m.bounds.is_empty())
        .min_by_key(|(_, m)| distance_squared(point, &m.bounds))
        .map(|(i, _)| i)
}

fn distance_squared(p: Point, r: &Rect) -> i128 {
    let dx = (i64::from(r.x) - i64::from(p.x))
        .max(i64::from(p.x) - (r.right() - 1))
        .max(0);
    let dy = (i64::from(r.y) - i64::from(p.y))
        .max(i64::from(p.y) - (r.bottom() - 1))
        .max(0);
    i128::from(dx) * i128::from(dx) + i128::from(dy) * i128::from(dy)
}

/// A box the Learner dragged, in CSS pixels from the overlay's top-left corner.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CssBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The size of the overlay's viewport in CSS pixels (`innerWidth` and `innerHeight`).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CssSize {
    pub width: f64,
    pub height: f64,
}

/// The smallest box (physical pixels, each way) worth capturing. A click without a drag, or a
/// slip of the hand, is below it and is treated as no box at all.
pub const MIN_BOX_PIXELS: u32 = 8;

/// Turns the box dragged in the overlay into physical pixels on the virtual desktop.
///
/// `overlay` is where the overlay's drawing area really is (its client rectangle, in physical
/// pixels) and `viewport` is how many CSS pixels the webview thinks it has. Dividing the two
/// gives the exact scale per axis, so a fractional scale factor (125 %, 175 %) that does not
/// divide the monitor evenly cannot shift the box by a pixel here and there. The result is
/// clipped to the overlay; `None` means nothing usable is left.
pub fn css_box_to_physical(b: CssBox, viewport: CssSize, overlay: Rect) -> Option<Rect> {
    if !(viewport.width > 0.0 && viewport.height > 0.0) || overlay.is_empty() {
        return None;
    }
    let all_finite = [b.x, b.y, b.width, b.height].iter().all(|v| v.is_finite());
    if !all_finite {
        return None;
    }
    let sx = f64::from(overlay.width) / viewport.width;
    let sy = f64::from(overlay.height) / viewport.height;

    // Normalise a box dragged up or to the left, then work in edges so rounding never
    // makes the box one pixel too wide.
    let (x0, x1) = (b.x.min(b.x + b.width), b.x.max(b.x + b.width));
    let (y0, y1) = (b.y.min(b.y + b.height), b.y.max(b.y + b.height));
    let left = ((x0 * sx).round() as i64).clamp(0, i64::from(overlay.width));
    let right = ((x1 * sx).round() as i64).clamp(0, i64::from(overlay.width));
    let top = ((y0 * sy).round() as i64).clamp(0, i64::from(overlay.height));
    let bottom = ((y1 * sy).round() as i64).clamp(0, i64::from(overlay.height));

    let width = (right - left) as u32;
    let height = (bottom - top) as u32;
    if width < MIN_BOX_PIXELS || height < MIN_BOX_PIXELS {
        return None;
    }
    Some(Rect {
        x: (i64::from(overlay.x) + left) as i32,
        y: (i64::from(overlay.y) + top) as i32,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitor(x: i32, y: i32, w: u32, h: u32, scale: f64) -> MonitorInfo {
        MonitorInfo {
            bounds: Rect::new(x, y, w, h),
            scale_factor: scale,
        }
    }

    #[test]
    fn rect_contains_is_half_open() {
        let r = Rect::new(10, 20, 5, 5);
        assert!(r.contains(Point { x: 10, y: 20 }));
        assert!(r.contains(Point { x: 14, y: 24 }));
        assert!(!r.contains(Point { x: 15, y: 24 }));
        assert!(!r.contains(Point { x: 14, y: 25 }));
        assert!(!Rect::new(0, 0, 0, 5).contains(Point { x: 0, y: 0 }));
    }

    #[test]
    fn rect_center_rounds_down_and_handles_negative_origins() {
        assert_eq!(Rect::new(0, 0, 11, 7).center(), Point { x: 5, y: 3 });
        assert_eq!(
            Rect::new(-1920, 0, 1920, 1080).center(),
            Point { x: -960, y: 540 }
        );
    }

    #[test]
    fn rect_intersect_clips_and_reports_no_overlap() {
        let a = Rect::new(0, 0, 100, 100);
        assert_eq!(
            a.intersect(&Rect::new(50, 60, 100, 100)),
            Some(Rect::new(50, 60, 50, 40))
        );
        assert_eq!(
            a.intersect(&Rect::new(100, 0, 10, 10)),
            None,
            "touching edges share no pixel"
        );
        assert_eq!(a.intersect(&Rect::new(-10, -10, 5, 5)), None);
        assert_eq!(
            a.intersect(&Rect::new(-10, -10, 20, 20)),
            Some(Rect::new(0, 0, 10, 10))
        );
    }

    #[test]
    fn rect_relative_to_shifts_by_the_origin() {
        let monitor = Rect::new(-1920, -200, 1920, 1080);
        assert_eq!(
            Rect::new(-1800, 0, 30, 40).relative_to(&monitor),
            Rect::new(120, 200, 30, 40)
        );
    }

    #[test]
    fn monitor_at_picks_the_monitor_holding_the_point() {
        let monitors = [
            monitor(0, 0, 1920, 1080, 1.0),
            monitor(1920, 0, 2560, 1440, 1.5),
            monitor(-1280, 100, 1280, 720, 1.0),
        ];
        assert_eq!(monitor_at(Point { x: 10, y: 10 }, &monitors), Some(0));
        assert_eq!(monitor_at(Point { x: 1920, y: 0 }, &monitors), Some(1));
        assert_eq!(monitor_at(Point { x: -1, y: 100 }, &monitors), Some(2));
        assert_eq!(monitor_at(Point { x: -1280, y: 819 }, &monitors), Some(2));
    }

    #[test]
    fn monitor_at_falls_to_the_nearest_monitor_in_a_gap() {
        // A 1080p monitor beside a 1440p one leaves a notch at (0..1920, 1080..1440).
        let monitors = [
            monitor(0, 0, 1920, 1080, 1.0),
            monitor(1920, 0, 2560, 1440, 1.0),
        ];
        assert_eq!(
            monitor_at(Point { x: 1000, y: 1300 }, &monitors),
            Some(0),
            "below the left monitor, nearest to it"
        );
        assert_eq!(
            monitor_at(Point { x: 1919, y: 1200 }, &monitors),
            Some(1),
            "one pixel from the right monitor, 120 from the left"
        );
        assert_eq!(monitor_at(Point { x: 99999, y: 0 }, &monitors), Some(1));
        assert_eq!(monitor_at(Point { x: 0, y: 0 }, &[]), None);
    }

    #[test]
    fn css_box_scales_by_the_real_window_size() {
        // A 2560x1440 monitor at 150 % shows a 1707 x 960 CSS viewport (rounded).
        let overlay = Rect::new(0, 0, 2560, 1440);
        let viewport = CssSize {
            width: 1706.6667,
            height: 960.0,
        };
        let b = CssBox {
            x: 100.0,
            y: 200.0,
            width: 300.0,
            height: 50.0,
        };
        let out = css_box_to_physical(b, viewport, overlay).unwrap();
        assert_eq!(out, Rect::new(150, 300, 450, 75));
    }

    #[test]
    fn css_box_adds_the_overlay_origin_on_a_monitor_left_of_the_primary() {
        let overlay = Rect::new(-1920, 0, 1920, 1080);
        let viewport = CssSize {
            width: 1920.0,
            height: 1080.0,
        };
        let b = CssBox {
            x: 10.0,
            y: 20.0,
            width: 100.0,
            height: 40.0,
        };
        let out = css_box_to_physical(b, viewport, overlay).unwrap();
        assert_eq!(out, Rect::new(-1910, 20, 100, 40));
    }

    #[test]
    fn css_box_dragged_up_and_left_is_normalised() {
        let overlay = Rect::new(0, 0, 1000, 1000);
        let viewport = CssSize {
            width: 1000.0,
            height: 1000.0,
        };
        let b = CssBox {
            x: 300.0,
            y: 300.0,
            width: -100.0,
            height: -50.0,
        };
        let out = css_box_to_physical(b, viewport, overlay).unwrap();
        assert_eq!(out, Rect::new(200, 250, 100, 50));
    }

    #[test]
    fn css_box_is_clipped_to_the_overlay() {
        let overlay = Rect::new(100, 50, 1000, 500);
        let viewport = CssSize {
            width: 1000.0,
            height: 500.0,
        };
        let b = CssBox {
            x: 900.0,
            y: 400.0,
            width: 400.0,
            height: 400.0,
        };
        let out = css_box_to_physical(b, viewport, overlay).unwrap();
        assert_eq!(out, Rect::new(1000, 450, 100, 100));
    }

    #[test]
    fn css_box_below_the_minimum_or_invalid_is_none() {
        let overlay = Rect::new(0, 0, 1000, 1000);
        let viewport = CssSize {
            width: 1000.0,
            height: 1000.0,
        };
        let mk = |x: f64, y: f64, width: f64, height: f64| CssBox {
            x,
            y,
            width,
            height,
        };
        assert_eq!(
            css_box_to_physical(mk(5.0, 5.0, 3.0, 100.0), viewport, overlay),
            None
        );
        assert_eq!(
            css_box_to_physical(mk(2000.0, 0.0, 50.0, 50.0), viewport, overlay),
            None
        );
        assert_eq!(
            css_box_to_physical(mk(f64::NAN, 0.0, 50.0, 50.0), viewport, overlay),
            None
        );
        let ok = mk(0.0, 0.0, 50.0, 50.0);
        let no_viewport = CssSize {
            width: 0.0,
            height: 10.0,
        };
        assert_eq!(css_box_to_physical(ok, no_viewport, overlay), None);
        assert_eq!(
            css_box_to_physical(ok, viewport, Rect::new(0, 0, 0, 0)),
            None
        );
    }

    #[test]
    fn rounding_edges_never_widens_the_box() {
        // 1.25 scale: 1.25 physical px per css px. Edges at 10.4 and 20.8 css px
        // are 13 and 26 physical px, so the box is 13 wide, not 14.
        let overlay = Rect::new(0, 0, 125, 125);
        let viewport = CssSize {
            width: 100.0,
            height: 100.0,
        };
        let b = CssBox {
            x: 10.4,
            y: 10.4,
            width: 10.4,
            height: 10.4,
        };
        let out = css_box_to_physical(b, viewport, overlay).unwrap();
        assert_eq!((out.x, out.width), (13, 13));
    }
}
