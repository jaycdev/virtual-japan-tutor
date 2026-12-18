import { describe, expect, it } from "vitest";

import {
  BIG_STEP_MS,
  MAX_CLIP_MS,
  MIN_CLIP_MS,
  STEP_MS,
  defaultRange,
  formatSeconds,
  keyboardTarget,
  moveHandle,
  msAtPointer,
  peakPath,
  percentOf,
  secondsBefore,
} from "./voiceRange.ts";

const DURATION = 30_000;

describe("moveHandle", () => {
  const range = { startMs: 10_000, endMs: 14_000 };

  it("moves the start", () => {
    expect(moveHandle(range, "start", 9_000, DURATION)).toEqual({ startMs: 9_000, endMs: 14_000 });
  });

  it("moves the end", () => {
    expect(moveHandle(range, "end", 16_500, DURATION)).toEqual({ startMs: 10_000, endMs: 16_500 });
  });

  it("keeps the handles inside the sound", () => {
    expect(moveHandle(range, "start", -500, DURATION).startMs).toBe(0);
    expect(moveHandle({ startMs: 20_000, endMs: 24_000 }, "end", 99_000, DURATION).endMs).toBe(DURATION);
  });

  it("does not let the start pass the end, leaving the shortest clip", () => {
    expect(moveHandle(range, "start", 20_000, DURATION)).toEqual({ startMs: 14_000 - MIN_CLIP_MS, endMs: 14_000 });
  });

  it("does not let the end pass the start", () => {
    expect(moveHandle(range, "end", 5_000, DURATION)).toEqual({ startMs: 10_000, endMs: 10_000 + MIN_CLIP_MS });
  });

  it("stops the dragged handle at 15 seconds", () => {
    expect(moveHandle(range, "end", 29_000, DURATION)).toEqual({ startMs: 10_000, endMs: 10_000 + MAX_CLIP_MS });
    const late = { startMs: 20_000, endMs: 24_000 };
    expect(moveHandle(late, "start", 0, DURATION)).toEqual({ startMs: 24_000 - MAX_CLIP_MS, endMs: 24_000 });
  });

  it("rounds to whole milliseconds", () => {
    expect(moveHandle(range, "start", 9_000.6, DURATION).startMs).toBe(9_001);
  });
});

describe("keyboardTarget", () => {
  const range = { startMs: 10_000, endMs: 14_000 };

  it("steps a tenth of a second with the arrows", () => {
    expect(keyboardTarget("ArrowRight", false, "start", range, DURATION)).toBe(10_000 + STEP_MS);
    expect(keyboardTarget("ArrowLeft", false, "end", range, DURATION)).toBe(14_000 - STEP_MS);
    expect(keyboardTarget("ArrowUp", false, "end", range, DURATION)).toBe(14_000 + STEP_MS);
    expect(keyboardTarget("ArrowDown", false, "start", range, DURATION)).toBe(10_000 - STEP_MS);
  });

  it("steps a second with Shift or the page keys", () => {
    expect(keyboardTarget("ArrowRight", true, "start", range, DURATION)).toBe(10_000 + BIG_STEP_MS);
    expect(keyboardTarget("PageDown", false, "end", range, DURATION)).toBe(14_000 - BIG_STEP_MS);
    expect(keyboardTarget("PageUp", false, "end", range, DURATION)).toBe(14_000 + BIG_STEP_MS);
  });

  it("jumps to the furthest the handle can go with Home and End", () => {
    expect(keyboardTarget("Home", false, "start", range, DURATION)).toBe(0);
    expect(keyboardTarget("End", false, "end", range, DURATION)).toBe(DURATION);
  });

  it("ignores other keys", () => {
    expect(keyboardTarget("a", false, "start", range, DURATION)).toBeNull();
    expect(keyboardTarget("Tab", false, "start", range, DURATION)).toBeNull();
  });
});

describe("defaultRange", () => {
  it("is the last three seconds", () => {
    expect(defaultRange(DURATION)).toEqual({ startMs: 27_000, endMs: DURATION });
  });

  it("is all of a shorter sound", () => {
    expect(defaultRange(1_500)).toEqual({ startMs: 0, endMs: 1_500 });
  });

  it("is nothing when the sound is too short to cut", () => {
    expect(defaultRange(MIN_CLIP_MS - 1)).toBeNull();
    expect(defaultRange(0)).toBeNull();
  });
});

describe("positions", () => {
  it("turns a pointer position into milliseconds along the track", () => {
    expect(msAtPointer(150, 100, 200, DURATION)).toBe(7_500);
    expect(msAtPointer(0, 100, 200, DURATION)).toBe(0);
    expect(msAtPointer(900, 100, 200, DURATION)).toBe(DURATION);
  });

  it("copes with a track that has no width yet", () => {
    expect(msAtPointer(50, 0, 0, DURATION)).toBe(0);
  });

  it("gives a percentage along the track", () => {
    expect(percentOf(7_500, DURATION)).toBe(25);
    expect(percentOf(5, 0)).toBe(0);
  });
});

describe("words for the numbers", () => {
  it("writes seconds with a decimal", () => {
    expect(formatSeconds(3_400)).toBe("3.4");
    expect(formatSeconds(15_000)).toBe("15.0");
    expect(formatSeconds(0)).toBe("0.0");
  });

  it("counts a position back from the capture", () => {
    expect(secondsBefore(DURATION - 4_200, DURATION)).toBe("4.2");
    expect(secondsBefore(DURATION, DURATION)).toBe("0.0");
  });
});

describe("peakPath", () => {
  it("draws one vertical stroke per peak, centred", () => {
    expect(peakPath([255, 0], 100)).toBe("M0.5 2V98M1.5 49.5V50.5");
  });

  it("is empty without peaks", () => {
    expect(peakPath([], 100)).toBe("");
  });
});
