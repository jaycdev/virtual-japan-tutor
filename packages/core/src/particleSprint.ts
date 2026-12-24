/** Pure helpers for Particle Sprint, shared by web and mobile. */
import { missedBlanks } from "./blankAnswer.ts";
import type { MissedRow } from "./practiceModes.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The particles not typed correctly, in their sentences, with why. */
export function missedParticles(exercises: readonly ExerciseView[]): MissedRow[] {
  return missedBlanks(exercises, (feedback) => feedback.reason);
}
