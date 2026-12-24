/** Pure helpers for Particle Sprint, shared by web and mobile. */
import type { MissedRow } from "./practiceModes.ts";
import { fillScene } from "./speedRun.ts";
import type { ExerciseView } from "./usePractice.ts";

/** The particles not typed correctly, in their sentences, with why. */
export function missedParticles(exercises: readonly ExerciseView[]): MissedRow[] {
  return exercises.flatMap(({ id, prompt, feedback }) =>
    !feedback || feedback.correct || feedback.answerText === undefined
      ? []
      : [
          {
            key: id,
            japanese: `${feedback.answerText} — ${fillScene(prompt, feedback.answerText)}`,
            ...(feedback.reason === undefined ? {} : { english: feedback.reason }),
          },
        ],
  );
}
