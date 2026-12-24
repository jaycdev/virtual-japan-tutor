/** Pure helpers for Mined Sentence Recall, shared by web and mobile. */
import { missedBlanks } from "./blankAnswer.ts";
import type { MissedRow } from "./practiceModes.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The words not typed correctly, in their sentences, with their meanings. */
export function missedMinedWords(exercises: readonly ExerciseView[]): MissedRow[] {
  return missedBlanks(exercises, (feedback) => feedback.meaning);
}
