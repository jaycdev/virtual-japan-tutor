/** Pure helpers for Listening Dictation, shared by web and mobile. */
import type { MissedRow } from "./practiceModes.ts";
import { fillScene, sceneVerdictLine } from "./speedRun.ts";
import type { AnswerFeedback, ExerciseView } from "./usePractice.ts";

/** The words not typed correctly, in their sentences. Skipped ones are left out. */
export function missedDictation(exercises: readonly ExerciseView[]): MissedRow[] {
  return exercises.flatMap(({ id, prompt, feedback }) =>
    !feedback || feedback.correct || feedback.skipped || feedback.answerText === undefined
      ? []
      : [
          {
            key: id,
            japanese: `${feedback.answerText} — ${fillScene(prompt, feedback.answerText)}`,
            ...(feedback.translation === undefined ? {} : { english: feedback.translation }),
          },
        ],
  );
}

/** The table entry for the line that states a finished sentence's verdict. */
export function dictationVerdictLine(feedback: AnswerFeedback): ReturnType<typeof sceneVerdictLine> {
  return feedback.skipped ? { k: "practice.skippedVerdict" } : sceneVerdictLine(feedback);
}
