import { describe, expect, it } from "vitest";
import { fillScene, formatRunTime, longestStreak } from "./speedRun.ts";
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
    expect(verbFormKey("plain past")).toBe("practice.formPlainPast");
    expect(verbFormKey("plain present")).toBe("practice.formPlainPresent");
    expect(verbFormKey("constructor")).toBeNull();
  });
});
