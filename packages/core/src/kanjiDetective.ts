/** Pure helpers for Kanji Detective, shared by web and mobile. */
import type { PracticeExercise } from "@vjt/api-client";
import type { StringKey } from "./i18n/strings.ts";
import type { TranslateParams } from "./i18n/translate.ts";
import type { MissedRow } from "./practiceModes.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The step a `kanji_word` is waiting for, or ended at. */
export type PracticeStep = NonNullable<PracticeExercise["step"]>;

/** The table entry for the line that states the settled reading. */
export function readingVerdictLine(
  reading: string,
  correct: boolean,
): { k: StringKey; params: TranslateParams } {
  return { k: correct ? "practice.readingRight" : "practice.readingWrong", params: { reading } };
}

/** The words not answered correctly, with their reading and meaning. */
export function missedKanjiWords(exercises: readonly ExerciseView[]): MissedRow[] {
  return exercises.flatMap(({ id, prompt, feedback }) =>
    !feedback || feedback.correct
      ? []
      : [
          {
            key: id,
            japanese: feedback.answerText === undefined ? prompt : `${prompt}（${feedback.answerText}）`,
            ...(feedback.meaning === undefined ? {} : { english: feedback.meaning }),
          },
        ],
  );
}
