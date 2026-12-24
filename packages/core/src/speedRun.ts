/**
 * Pure helpers for the Speed-Run, shared by web and mobile.
 */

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
