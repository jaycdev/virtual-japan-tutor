/**
 * Pure helpers for the results of any Practice Mode. The server saves neither
 * the streak nor the time.
 */

/** The longest run of correct answers, in exercise order; skipped ones don't count. */
export function longestStreak(
  exercises: readonly { feedback: { correct: boolean; skipped?: boolean } | null }[],
): number {
  let best = 0;
  let run = 0;
  for (const exercise of exercises) {
    if (exercise.feedback?.skipped) continue;
    run = exercise.feedback?.correct ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** A run time as m:ss, whole seconds rounded down. */
export function formatRunTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
