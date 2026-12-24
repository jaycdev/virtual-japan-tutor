/**
 * Pure helpers for Exercises that fill a blank, shared by web and mobile.
 */
import type { StringKey } from "./i18n/strings.ts";
import type { TranslateParams } from "./i18n/translate.ts";
import type { MissedRow } from "./practiceModes.ts";
import type { AnswerFeedback, ExerciseView } from "./usePractice.ts";

/** The table entry for the line that states a finished Exercise's verdict. */
export function answerVerdictLine({
  correct,
  verdict,
  givenText,
  answerText,
}: Pick<AnswerFeedback, "correct" | "verdict" | "givenText" | "answerText">): {
  k: StringKey;
  params?: TranslateParams;
} {
  if (correct) return { k: "practice.correct" };
  if (verdict === "partner") return { k: "practice.partnerVerb" };
  // The answer arrives with the refreshed session, so it can be briefly missing.
  if (answerText === undefined) return { k: "practice.notQuite" };
  // No typed text means the Learner asked to see the answer.
  return {
    k: givenText === undefined ? "practice.correctAnswer" : "practice.notQuiteAnswer",
    params: { answer: answerText },
  };
}

/** The prompt with its blank filled in. */
export function fillBlank(prompt: string, text: string): string {
  return prompt.replace(/[＿_]+/u, () => text);
}

/**
 * The answers missed, each in its sentence, with the English that goes with it.
 * Skipped Exercises are left out.
 */
export function missedBlanks(
  exercises: readonly ExerciseView[],
  english: (feedback: AnswerFeedback) => string | undefined,
): MissedRow[] {
  return exercises.flatMap(({ id, prompt, feedback }) => {
    if (!feedback || feedback.correct || feedback.skipped || feedback.answerText === undefined) return [];
    const line = english(feedback);
    return [
      {
        key: id,
        japanese: `${feedback.answerText} — ${fillBlank(prompt, feedback.answerText)}`,
        ...(line === undefined ? {} : { english: line }),
      },
    ];
  });
}
