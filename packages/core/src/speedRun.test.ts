import { describe, expect, it } from "vitest";
import { formatRunTime, longestStreak } from "./results.ts";
import { fillScene, missedPairs, sceneVerdictLine } from "./speedRun.ts";
import { verbFormKey } from "./i18n/errorMessages.ts";

const marks = (...values: (boolean | null)[]) =>
  values.map((correct) => ({ feedback: correct === null ? null : { correct } }));

describe("Speed-Run helpers", () => {
  it("finds the longest run of correct answers", () => {
    expect(longestStreak(marks(true, true, false, true, true, true, false))).toBe(3);
    expect(longestStreak(marks(true, null, true))).toBe(1);
    expect(longestStreak([])).toBe(0);
  });

  it("formats a run time as m:ss", () => {
    expect(formatRunTime(0)).toBe("0:00");
    expect(formatRunTime(65_900)).toBe("1:05");
    expect(formatRunTime(600_000)).toBe("10:00");
  });

  it("fills the blank of a Scene", () => {
    expect(fillScene("風が強くて、ドア＿＿＿。", "が開いた")).toBe("風が強くて、ドアが開いた。");
  });

  it("names the string for a verb form", () => {
    expect(verbFormKey("plain_past")).toBe("practice.formPlainPast");
    expect(verbFormKey("plain_present")).toBe("practice.formPlainPresent");
  });

  it("lists each missed Verb Pair once, by dictionary words", () => {
    const open = { intransitive: "開く", transitive: "開ける" };
    const close = { intransitive: "閉まる", transitive: "閉める" };
    const start = { intransitive: "始まる", transitive: "始める" };
    const ex = (correct: boolean, pair?: typeof open) => ({ feedback: { correct, pair } });
    expect(
      missedPairs([ex(false, open), ex(true, start), ex(false, close), ex(false, open), { feedback: null }]),
    ).toEqual([open, close]);
    expect(missedPairs([ex(true, open)])).toEqual([]);
  });

  it("chooses the verdict line", () => {
    const base = { correct: false, givenText: "x", answerText: "が開いた" };
    expect(sceneVerdictLine({ ...base, correct: true })).toEqual({ k: "practice.correct" });
    expect(sceneVerdictLine({ ...base, verdict: "partner" })).toEqual({ k: "practice.partnerVerb" });
    expect(sceneVerdictLine({ ...base, answerText: undefined })).toEqual({ k: "practice.notQuite" });
    expect(sceneVerdictLine(base)).toEqual({ k: "practice.notQuiteAnswer", params: { answer: "が開いた" } });
    // No typed text means the Learner asked to see the answer.
    expect(sceneVerdictLine({ ...base, givenText: undefined })).toEqual({
      k: "practice.correctAnswer",
      params: { answer: "が開いた" },
    });
  });
});
