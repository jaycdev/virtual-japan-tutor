// The Voice Clip's range on the waveform, as plain functions: where the handles may go, what the
// keys do to them, and the numbers the picture needs. The limits are the server's (ADR 0019,
// 15 s) and the Rust side's (audio/voice.rs `clamp_range`, which makes the same fit), so a
// range made here is the range that is cut.

import type { VoiceRange } from "../ipc/types.ts";

/** A Voice Clip is at most 15 seconds. */
export const MAX_CLIP_MS = 15_000;
/** The shortest clip that is cut. */
export const MIN_CLIP_MS = 100;
/** One arrow key press moves a handle this far; Shift or the page keys move it further. */
export const STEP_MS = 100;
export const BIG_STEP_MS = 1_000;
/** What "turn No audio off" selects when no voice was found: the last few seconds. */
const DEFAULT_CLIP_MS = 3_000;

export type Handle = "start" | "end";

/**
 * Moves one handle to `toMs`. It stays inside the sound, never passes the other handle (the
 * clip keeps at least the shortest length) and never makes the clip longer than 15 s: the
 * dragged handle stops there.
 */
export function moveHandle(range: VoiceRange, handle: Handle, toMs: number, durationMs: number): VoiceRange {
  const to = Math.round(toMs);
  if (handle === "start") {
    const lowest = Math.max(0, range.endMs - MAX_CLIP_MS);
    const highest = range.endMs - MIN_CLIP_MS;
    return { startMs: Math.min(Math.max(to, lowest), highest), endMs: range.endMs };
  }
  const lowest = range.startMs + MIN_CLIP_MS;
  const highest = Math.min(durationMs, range.startMs + MAX_CLIP_MS);
  return { startMs: range.startMs, endMs: Math.min(Math.max(to, lowest), highest) };
}

/**
 * Where a key sends a handle (before `moveHandle` fits it), or `null` for a key that is not
 * for the handle. Arrows step a tenth of a second, and a second with Shift; the page keys step
 * a second; Home and End go as far as the handle can.
 */
export function keyboardTarget(
  key: string,
  shift: boolean,
  handle: Handle,
  range: VoiceRange,
  durationMs: number,
): number | null {
  const at = handle === "start" ? range.startMs : range.endMs;
  const small = shift ? BIG_STEP_MS : STEP_MS;
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return at - small;
    case "ArrowRight":
    case "ArrowUp":
      return at + small;
    case "PageDown":
      return at - BIG_STEP_MS;
    case "PageUp":
      return at + BIG_STEP_MS;
    case "Home":
      return 0;
    case "End":
      return durationMs;
    default:
      return null;
  }
}

/** The range to start from when the Learner wants audio but no voice was found. */
export function defaultRange(durationMs: number): VoiceRange | null {
  if (durationMs < MIN_CLIP_MS) return null;
  return { startMs: Math.max(0, durationMs - DEFAULT_CLIP_MS), endMs: durationMs };
}

/** How far along a track of `width` pixels (starting at `left`) a pointer is, in milliseconds. */
export function msAtPointer(clientX: number, left: number, width: number, durationMs: number): number {
  if (width <= 0) return 0;
  const along = Math.min(Math.max((clientX - left) / width, 0), 1);
  return along * durationMs;
}

export function percentOf(ms: number, durationMs: number): number {
  return durationMs > 0 ? (ms / durationMs) * 100 : 0;
}

/** Seconds with a decimal: `3.4`. */
export function formatSeconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

/** How long before the capture a position is, in seconds: the sound ends at the capture. */
export function secondsBefore(ms: number, durationMs: number): string {
  return formatSeconds(durationMs - ms);
}

/**
 * The waveform as one SVG path: a vertical stroke for each peak, centred on a drawing
 * `height` tall and as wide as there are peaks. A silent peak still gets a hairline.
 */
export function peakPath(peaks: readonly number[], height: number): string {
  const middle = height / 2;
  const tidy = (n: number) => Number(n.toFixed(1));
  return peaks
    .map((peak, index) => {
      const half = Math.max((peak / 255) * (middle - 2), 0.5);
      return `M${tidy(index + 0.5)} ${tidy(middle - half)}V${tidy(middle + half)}`;
    })
    .join("");
}
