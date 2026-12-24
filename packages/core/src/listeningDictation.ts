/** Pure helpers for Listening Dictation, shared by web and mobile. */
import { answerVerdictLine, missedBlanks } from "./blankAnswer.ts";
import type { MissedRow } from "./practiceModes.ts";
import type { DictationClip } from "./useDictationAudio.ts";
import type { AnswerFeedback, ExerciseView } from "./usePractice.ts";

/** The words not typed correctly, in their sentences. Skipped ones are left out. */
export function missedDictation(exercises: readonly ExerciseView[]): MissedRow[] {
  return missedBlanks(exercises, (feedback) => feedback.translation);
}

/** The clip to fetch ahead: the one of the exercise after `currentId`. */
export function nextDictationClip(exercises: readonly ExerciseView[], currentId: string): DictationClip | null {
  return exercises[exercises.findIndex((ex) => ex.id === currentId) + 1]?.dictation ?? null;
}

/** The table entry for the line that states a finished sentence's verdict. */
export function dictationVerdictLine(feedback: AnswerFeedback): ReturnType<typeof answerVerdictLine> {
  return feedback.skipped ? { k: "practice.skippedVerdict" } : answerVerdictLine(feedback);
}
