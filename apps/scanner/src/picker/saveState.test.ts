import type { MinedSentence } from "@vjt/api-client";
import { describe, expect, it } from "vitest";

import { idleSave, saveReducer, type SaveAction, type SaveRequest, type SaveState } from "./saveState.ts";

const REQUEST: SaveRequest = {
  text: "猫が好きです。",
  source: "Some Game",
  targets: [{ entSeq: 1467640, spelling: "猫" }],
  merge: false,
  replaceSnapshot: false,
  replaceVoiceClip: false,
};

const SENTENCE = { id: "ms-1", text: "猫が好きです。", source: "Some Game", hasSnapshot: true, hasVoiceClip: true } as MinedSentence;

function run(...actions: SaveAction[]): SaveState {
  return actions.reduce(saveReducer, idleSave);
}

const saveNew: SaveAction[] = [{ type: "request", request: REQUEST }];
const duplicate: SaveAction[] = [...saveNew, { type: "outcome", outcome: { kind: "duplicate", existing: SENTENCE } }];

describe("the save, step by step", () => {
  it("starts idle and saves on request", () => {
    expect(idleSave).toEqual({ status: "idle" });
    expect(run(...saveNew)).toEqual({ status: "saving", request: REQUEST });
  });

  it("is saved when the server took the sentence, new or merged", () => {
    expect(run(...saveNew, { type: "outcome", outcome: { kind: "saved", sentence: SENTENCE, merged: false } })).toEqual({
      status: "saved",
      sentence: SENTENCE,
      merged: false,
    });
    expect(
      run(
        { type: "request", request: { ...REQUEST, merge: true } },
        { type: "outcome", outcome: { kind: "saved", sentence: SENTENCE, merged: true } },
      ),
    ).toMatchObject({ status: "saved", merged: true });
  });

  it("asks about a duplicate, with nothing to replace until the Learner says so", () => {
    expect(run(...duplicate)).toEqual({
      status: "duplicate",
      request: REQUEST,
      existing: SENTENCE,
      replaceSnapshot: false,
      replaceVoiceClip: false,
    });
  });

  it("keeps what the Learner chose to replace, per kind of media", () => {
    const state = run(
      ...duplicate,
      { type: "replace", slot: "snapshot", replace: true },
      { type: "replace", slot: "voiceClip", replace: true },
      { type: "replace", slot: "snapshot", replace: false },
    );
    expect(state).toMatchObject({ status: "duplicate", replaceSnapshot: false, replaceVoiceClip: true });
  });

  it("merges by sending the same request again with merge and the choices", () => {
    const state = run(...duplicate, { type: "replace", slot: "voiceClip", replace: true }, { type: "merge" });
    expect(state).toEqual({
      status: "saving",
      request: { ...REQUEST, merge: true, replaceSnapshot: false, replaceVoiceClip: true },
    });
  });

  it("goes back to editing when the Learner cancels the merge", () => {
    expect(run(...duplicate, { type: "cancelDuplicate" })).toEqual(idleSave);
  });

  it("shows a failure and lets the Learner try again", () => {
    const failed = run(...saveNew, { type: "outcome", outcome: { kind: "unreachable" } });
    expect(failed).toEqual({ status: "failed", failure: { kind: "unreachable" } });
    expect(saveReducer(failed, { type: "request", request: REQUEST })).toMatchObject({ status: "saving" });
  });

  it("treats a duplicate that answers a merge as a failure, not another question", () => {
    const state = run(
      { type: "request", request: { ...REQUEST, merge: true } },
      { type: "outcome", outcome: { kind: "duplicate", existing: SENTENCE } },
    );
    expect(state.status).toBe("failed");
  });

  it("drops a question or an error when the Learner changes the sentence, the Source or the words", () => {
    expect(run(...duplicate, { type: "edited" })).toEqual(idleSave);
    expect(run(...saveNew, { type: "outcome", outcome: { kind: "noToken" } }, { type: "edited" })).toEqual(idleSave);
  });

  it("does not let an edit disturb a save under way or a sentence already saved", () => {
    const saving = run(...saveNew);
    expect(saveReducer(saving, { type: "edited" })).toBe(saving);
    const saved = run(...saveNew, { type: "outcome", outcome: { kind: "saved", sentence: SENTENCE, merged: false } });
    expect(saveReducer(saved, { type: "edited" })).toBe(saved);
  });

  it("ignores an answer when no save is under way", () => {
    expect(saveReducer(idleSave, { type: "outcome", outcome: { kind: "unreachable" } })).toBe(idleSave);
  });

  it("gives up a save that was waiting for a clip that could not be made", () => {
    expect(run(...saveNew, { type: "abort" })).toEqual(idleSave);
  });

  it("does not start a second save while one is under way", () => {
    const saving = run(...saveNew);
    expect(saveReducer(saving, { type: "request", request: { ...REQUEST, text: "x" } })).toBe(saving);
  });
});
