import { describe, expect, it } from "vitest";
import { answerVerdictLine, fillBlank } from "./blankAnswer.ts";

describe("blank answer helpers", () => {
  it("fills the blank of a prompt", () => {
    expect(fillBlank("風が強くて、ドア＿＿＿。", "が開いた")).toBe("風が強くて、ドアが開いた。");
  });

  it("chooses the verdict line", () => {
    const base = { correct: false, givenText: "x", answerText: "が開いた" };
    expect(answerVerdictLine({ ...base, correct: true })).toEqual({ k: "practice.correct" });
    expect(answerVerdictLine({ ...base, verdict: "partner" })).toEqual({ k: "practice.partnerVerb" });
    expect(answerVerdictLine({ ...base, answerText: undefined })).toEqual({ k: "practice.notQuite" });
    expect(answerVerdictLine(base)).toEqual({ k: "practice.notQuiteAnswer", params: { answer: "が開いた" } });
    // No typed text means the Learner asked to see the answer.
    expect(answerVerdictLine({ ...base, givenText: undefined })).toEqual({
      k: "practice.correctAnswer",
      params: { answer: "が開いた" },
    });
  });
});
