/**
 * Pure helpers for the Speed-Run, shared by web and mobile.
 */
import type { StringKey } from "./i18n/strings.ts";
import type { TranslateParams } from "./i18n/translate.ts";
import type { AnswerFeedback } from "./usePractice.ts";

/** A Verb Pair by its two dictionary words. */
export interface VerbPairWords {
  intransitive: string;
  transitive: string;
}

/** The pairs of the Scenes not answered correctly, each once, in exercise order. */
export function missedPairs(
  exercises: readonly { feedback: { correct: boolean; pair?: VerbPairWords } | null }[],
): VerbPairWords[] {
  const missed = new Map<string, VerbPairWords>();
  for (const { feedback } of exercises) {
    if (!feedback?.correct && feedback?.pair) {
      missed.set(`${feedback.pair.intransitive} ${feedback.pair.transitive}`, feedback.pair);
    }
  }
  return [...missed.values()];
}

/** The table entry for the line that states a finished Scene's verdict. */
export function sceneVerdictLine({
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

/** The Scene with its blank filled in. */
export function fillScene(prompt: string, text: string): string {
  return prompt.replace(/[＿_]+/u, () => text);
}
