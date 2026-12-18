import { describe, expect, it } from "vitest";

import { audioInfo } from "../test/fixtures.ts";
import { toCaptureResult, type CapturedVoice } from "./types.ts";

describe("toCaptureResult", () => {
  const info = {
    id: 7,
    capturedAtMs: 1_700_000_000_000,
    boxWidth: 420,
    boxHeight: 90,
    snapshotWidth: 1280,
    snapshotHeight: 720,
    snapshotSource: "window" as const,
    window: { title: "Visual Novel", process: "vn" },
    audio: audioInfo(),
  };

  it("gathers a capture into the one value the full picker takes", () => {
    const boxPng = new Uint8Array([1]);
    const snapshotWebp = new Uint8Array([2]);
    const clip = { bytes: new Uint8Array([3]), mime: "audio/ogg" as const, durationMs: 2_400 };
    const voice: CapturedVoice = { status: "ready", clip };
    expect(toCaptureResult({ info, boxPng, snapshotWebp, sentence: "猫が好きです。", ocrText: "猫が好きです", voice })).toEqual({
      captureId: 7,
      capturedAtMs: 1_700_000_000_000,
      sentence: "猫が好きです。",
      ocrText: "猫が好きです",
      box: { bytes: boxPng, mime: "image/png", width: 420, height: 90 },
      snapshot: { bytes: snapshotWebp, mime: "image/webp", width: 1280, height: 720 },
      snapshotSource: "window",
      window: { title: "Visual Novel", process: "vn" },
      voice: { status: "ready", clip },
    });
  });

  it("keeps the corrected sentence apart from what was read, and allows no window", () => {
    const result = toCaptureResult({
      info: { ...info, window: null, snapshotSource: "box" },
      boxPng: new Uint8Array(),
      snapshotWebp: new Uint8Array(),
      sentence: "typed",
      ocrText: null,
      voice: { status: "none" },
    });
    expect(result.ocrText).toBeNull();
    expect(result.sentence).toBe("typed");
    expect(result.window).toBeNull();
    expect(result.snapshotSource).toBe("box");
    expect(result.voice).toEqual({ status: "none" });
  });
});
