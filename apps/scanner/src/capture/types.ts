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
}

export interface CaptureParts {
  info: CaptureInfo;
  boxPng: Uint8Array;
  snapshotWebp: Uint8Array;
  sentence: string;
  ocrText: string | null;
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
  };
}
