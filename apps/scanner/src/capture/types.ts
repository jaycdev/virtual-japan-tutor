// The seam between the basic picker and the full picker (a later step of issue #152): one typed
// value that holds everything a Mined Sentence needs from a capture. The basic picker shows it
// and lets the Learner correct the text; the full picker will add the translation, the Word
// choices and saving to the server, taking this value as its input.

import type { CaptureInfo, SnapshotSource, WindowMeta } from "../ipc/types.ts";

export interface CapturedImage {
  bytes: Uint8Array;
  mime: "image/png" | "image/webp";
  width: number;
  height: number;
}

/** The sound of a Mined Sentence: the line's Voice Clip, ready to upload. */
export interface VoiceClip {
  /** Opus in an Ogg file, at most 15 s and 300 KB: what the server accepts (ADR 0019). */
  bytes: Uint8Array;
  mime: "audio/ogg";
  durationMs: number;
}

/**
 * Where the Voice Clip stands. The picker cuts it a moment after the Learner stops moving the
 * handles, so a save step waits for `encoding` to become `ready`. `none` is a sentence saved
 * without a Voice Clip, by choice or because there was no sound.
 */
export type CapturedVoice =
  | { status: "none" }
  | { status: "encoding" }
  | { status: "ready"; clip: VoiceClip }
  | { status: "failed"; message: string };

export interface CaptureResult {
  /** Which capture this is; a new capture has a new id. */
  captureId: number;
  capturedAtMs: number;
  /** The sentence as the Learner has it now: the OCR text, as corrected. */
  sentence: string;
  /** What the server read, before any correction; `null` when nothing was read. */
  ocrText: string | null;
  /** The box the Learner drew, as the PNG that was sent to be read. */
  box: CapturedImage;
  /** The whole-window picture (or just the box, see `snapshotSource`) as lossy WebP. */
  snapshot: CapturedImage;
  snapshotSource: SnapshotSource;
  /** The window under the box and its program; `null` when there was none. */
  window: WindowMeta | null;
  /** The Voice Clip as the Learner has it now. Upload `voice.clip.bytes` as the sentence's audio. */
  voice: CapturedVoice;
}

export interface CaptureParts {
  info: CaptureInfo;
  boxPng: Uint8Array;
  snapshotWebp: Uint8Array;
  sentence: string;
  ocrText: string | null;
  voice: CapturedVoice;
}

export function toCaptureResult(parts: CaptureParts): CaptureResult {
  const { info } = parts;
  return {
    captureId: info.id,
    capturedAtMs: info.capturedAtMs,
    sentence: parts.sentence,
    ocrText: parts.ocrText,
    box: { bytes: parts.boxPng, mime: "image/png", width: info.boxWidth, height: info.boxHeight },
    snapshot: {
      bytes: parts.snapshotWebp,
      mime: "image/webp",
      width: info.snapshotWidth,
      height: info.snapshotHeight,
    },
    snapshotSource: info.snapshotSource,
    window: info.window,
    voice: parts.voice,
  };
}
