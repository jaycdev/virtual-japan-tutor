import { describe, expect, it } from "vitest";
import { formatRunTime, longestStreak } from "./results.ts";
import { missedPairs } from "./speedRun.ts";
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
});
