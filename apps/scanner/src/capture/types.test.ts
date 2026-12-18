import { describe, expect, it } from "vitest";

import { toCaptureResult } from "./types.ts";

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
  };

  it("gathers a capture into the one value the full picker takes", () => {
    const boxPng = new Uint8Array([1]);
    const snapshotWebp = new Uint8Array([2]);
    expect(toCaptureResult({ info, boxPng, snapshotWebp, sentence: "猫が好きです。", ocrText: "猫が好きです" })).toEqual({
      captureId: 7,
      capturedAtMs: 1_700_000_000_000,
      sentence: "猫が好きです。",
      ocrText: "猫が好きです",
      box: { bytes: boxPng, mime: "image/png", width: 420, height: 90 },
      snapshot: { bytes: snapshotWebp, mime: "image/webp", width: 1280, height: 720 },
      snapshotSource: "window",
      window: { title: "Visual Novel", process: "vn" },
    });
  });

  it("keeps the corrected sentence apart from what was read, and allows no window", () => {
    const result = toCaptureResult({
      info: { ...info, window: null, snapshotSource: "box" },
      boxPng: new Uint8Array(),
      snapshotWebp: new Uint8Array(),
      sentence: "typed",
      ocrText: null,
    });
    expect(result.ocrText).toBeNull();
    expect(result.sentence).toBe("typed");
    expect(result.window).toBeNull();
    expect(result.snapshotSource).toBe("box");
  });
});
