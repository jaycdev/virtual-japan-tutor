import { describe, expect, it } from "vitest";

import type { CaptureInfo } from "../ipc/types.ts";
import { audioInfo, silentAudio } from "../test/fixtures.ts";
import { initialPickerState, pickerReducer, readingNotice, textOf, type PickerState } from "./pickerState.ts";

function info(id: number, over: Partial<CaptureInfo> = {}): CaptureInfo {
  return {
    id,
    capturedAtMs: 1_700_000_000_000,
    boxWidth: 400,
    boxHeight: 80,
    snapshotWidth: 1280,
    snapshotHeight: 720,
    snapshotSource: "window",
    window: { title: "Some Game", process: "game" },
    audio: audioInfo(),
    ...over,
  };
}

function reduce(state: PickerState, ...actions: Parameters<typeof pickerReducer>[1][]): PickerState {
  return actions.reduce(pickerReducer, state);
}

describe("the picker states", () => {
  it("waits for Rust before saying anything", () => {
    expect(initialPickerState.loaded).toBe(false);
  });

  it("is empty when nothing has been captured", () => {
    const state = reduce(initialPickerState, { type: "viewLoaded", capture: null, failure: null });
    expect(state).toMatchObject({ loaded: true, capture: null, failure: null });
  });

  it("shows why the last capture failed", () => {
    const failure = { code: "noLastBox", detail: "" } as const;
    const state = reduce(initialPickerState, { type: "viewLoaded", capture: null, failure });
    expect(state).toMatchObject({ loaded: true, capture: null, failure });
  });

  it("starts reading when a capture arrives, and clears an old failure", () => {
    const failed = reduce(initialPickerState, { type: "captureFailed", failure: { code: "captureFailed", detail: "x" } });
    const state = reduce(failed, { type: "captureReady", capture: info(1) });
    expect(state).toMatchObject({ capture: { id: 1 }, failure: null, ocr: { status: "reading" }, text: "" });
  });

  it("puts the text read into the box", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "readFinished", id: 1, outcome: { kind: "text", text: "猫が好きです。" } },
    );
    expect(state.text).toBe("猫が好きです。");
    expect(state.ocr).toEqual({ status: "done", outcome: { kind: "text", text: "猫が好きです。" } });
  });

  it("leaves the box empty when no text was found", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "readFinished", id: 1, outcome: { kind: "empty" } },
    );
    expect(state.text).toBe("");
    expect(readingNotice(state.ocr)).toEqual({ kind: "empty" });
  });

  it("never overwrites what the Learner typed with a late read", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "edit", text: "自分で書いた" },
      { type: "readFinished", id: 1, outcome: { kind: "text", text: "読んだ文" } },
    );
    expect(state.text).toBe("自分で書いた");
  });

  it("ignores a read that belongs to an older capture", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "captureReady", capture: info(2) },
      { type: "readFinished", id: 1, outcome: { kind: "text", text: "old" } },
    );
    expect(state.capture?.id).toBe(2);
    expect(state.text).toBe("");
    expect(state.ocr).toEqual({ status: "reading" });
  });

  it("starts fresh for a new capture, dropping the old edits", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "edit", text: "typed" },
      { type: "captureReady", capture: info(2) },
    );
    expect(state).toMatchObject({ text: "", edited: false, ocr: { status: "reading" } });
  });

  it("keeps the edits when the same capture is announced again", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "edit", text: "typed" },
      { type: "viewLoaded", capture: info(1), failure: null },
    );
    expect(state.text).toBe("typed");
  });

  it("reads again on request, keeping the typed text", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "readFinished", id: 1, outcome: { kind: "empty" } },
      { type: "edit", text: "typed" },
      { type: "readStarted", id: 1 },
    );
    expect(state.ocr).toEqual({ status: "reading" });
    expect(state.text).toBe("typed");
  });

  it("drops the capture when a later one fails", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "captureFailed", failure: { code: "captureFailed", detail: "gone" } },
    );
    expect(state.capture).toBeNull();
    expect(state.failure).toEqual({ code: "captureFailed", detail: "gone" });
  });
});

describe("the Voice Clip choice", () => {
  const found = { startMs: 10_000, endMs: 12_400 };

  it("starts from the voice that was found", () => {
    const state = reduce(initialPickerState, { type: "captureReady", capture: info(1) });
    expect(state.voice).toEqual({ noAudio: false, range: found });
  });

  it("starts with no audio when nothing sounded like voice", () => {
    const state = reduce(initialPickerState, {
      type: "captureReady",
      capture: info(1, { audio: audioInfo({ selection: null }) }),
    });
    expect(state.voice).toEqual({ noAudio: true, range: null });
  });

  it("starts with no audio when there was no sound at all", () => {
    const state = reduce(initialPickerState, { type: "captureReady", capture: info(1, { audio: silentAudio() }) });
    expect(state.voice).toEqual({ noAudio: true, range: null });
  });

  it("takes the range the handles are moved to, and wants it", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "voiceNoAudio", noAudio: true },
      { type: "voiceRange", range: { startMs: 9_000, endMs: 12_400 } },
    );
    expect(state.voice).toEqual({ noAudio: false, range: { startMs: 9_000, endMs: 12_400 } });
  });

  it("keeps the range while no audio is on, so turning it off brings it back", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "voiceNoAudio", noAudio: true },
    );
    expect(state.voice).toEqual({ noAudio: true, range: found });
    expect(reduce(state, { type: "voiceNoAudio", noAudio: false }).voice).toEqual({ noAudio: false, range: found });
  });

  it("offers the last three seconds when audio is wanted and no voice was found", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1, { audio: audioInfo({ selection: null }) }) },
      { type: "voiceNoAudio", noAudio: false },
    );
    expect(state.voice).toEqual({ noAudio: false, range: { startMs: 27_000, endMs: 30_000 } });
  });

  it("cannot want audio when there is none to pick from", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1, { audio: silentAudio("noDevice") }) },
      { type: "voiceNoAudio", noAudio: false },
    );
    expect(state.voice).toEqual({ noAudio: true, range: null });
  });

  it("starts over for the next capture", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "voiceRange", range: { startMs: 1_000, endMs: 2_000 } },
      { type: "captureReady", capture: info(2, { audio: audioInfo({ selection: { startMs: 5_000, endMs: 6_000 } }) }) },
    );
    expect(state.voice).toEqual({ noAudio: false, range: { startMs: 5_000, endMs: 6_000 } });
  });

  it("keeps the choice when the same capture is announced again", () => {
    const state = reduce(
      initialPickerState,
      { type: "captureReady", capture: info(1) },
      { type: "voiceRange", range: { startMs: 1_000, endMs: 2_000 } },
      { type: "viewLoaded", capture: info(1), failure: null },
    );
    expect(state.voice.range).toEqual({ startMs: 1_000, endMs: 2_000 });
  });
});

describe("what the reading says", () => {
  it("names each way reading ends", () => {
    expect(readingNotice({ status: "reading" })).toEqual({ kind: "reading" });
    expect(readingNotice({ status: "done", outcome: { kind: "text", text: "a" } })).toEqual({ kind: "text" });
    expect(readingNotice({ status: "done", outcome: { kind: "notAssigned" } })).toEqual({ kind: "notAssigned" });
    expect(readingNotice({ status: "done", outcome: { kind: "failed", code: "ocr_timeout", message: "slow" } })).toEqual({
      kind: "failed",
      message: "slow",
    });
    expect(readingNotice({ status: "done", outcome: { kind: "notConfigured" } })).toEqual({ kind: "needsSetup" });
    expect(readingNotice({ status: "done", outcome: { kind: "noToken" } })).toEqual({ kind: "needsSetup" });
    expect(readingNotice({ status: "done", outcome: { kind: "unauthorized" } })).toEqual({ kind: "unauthorized" });
    expect(readingNotice({ status: "done", outcome: { kind: "forbidden" } })).toEqual({ kind: "unauthorized" });
    expect(readingNotice({ status: "done", outcome: { kind: "unreachable" } })).toEqual({ kind: "unreachable" });
  });

  it("only text outcomes put text in the box", () => {
    expect(textOf({ kind: "text", text: "a" })).toBe("a");
    expect(textOf({ kind: "notAssigned" })).toBe("");
  });
});
