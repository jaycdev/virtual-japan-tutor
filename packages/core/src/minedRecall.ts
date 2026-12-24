/** Pure helpers for Mined Sentence Recall, shared by web and mobile. */
import type { MissedRow } from "./practiceModes.ts";
import { fillScene } from "./speedRun.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The words not typed correctly, in their sentences, with their meanings. */
export function missedMinedWords(exercises: readonly ExerciseView[]): MissedRow[] {
  return exercises.flatMap(({ id, prompt, feedback }) =>
    !feedback || feedback.correct || feedback.answerText === undefined
      ? []
      : [
          {
            key: id,
            japanese: `${feedback.answerText} — ${fillScene(prompt, feedback.answerText)}`,
            ...(feedback.meaning === undefined ? {} : { english: feedback.meaning }),
          },
        ],
  );
}
