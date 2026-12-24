/** Pure helpers for Synonym Showdown, shared by web and mobile. */
import type { MissedRow } from "./practiceModes.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The expressions not picked correctly, with why each fits its sentence. */
export function missedExpressions(exercises: readonly ExerciseView[]): MissedRow[] {
  return exercises.flatMap(({ id, feedback }) =>
    !feedback || feedback.correct || feedback.answerText === undefined
      ? []
      : [
          {
            key: id,
            japanese: feedback.answerText,
            ...(feedback.reason === undefined ? {} : { english: feedback.reason }),
          },
        ],
  );
}
