import type { MinedSentenceTarget, StoryToken } from "@vjt/api-client";

/** The most Target Words one Mined Sentence can have (the server refuses more). */
export const MAX_TARGET_WORDS = 50;

/**
 * Whether a word of a tokenized sentence can be a Target Word (GLOSSARY: Target
 * Word): only a word that links to a dictionary entry can, whether or not it is
 * a Known Item yet. Punctuation, particles and anything the dictionary does not
 * know carry no `entSeq`.
 */
export function canPick(token: StoryToken): token is StoryToken & { entSeq: number } {
  return token.entSeq !== undefined;
}

/** The Target Word a picked word stands for: its entry and the spelling as it appears in the sentence. */
export function targetFor(token: StoryToken & { entSeq: number }): MinedSentenceTarget {
  return { entSeq: token.entSeq, spelling: token.surface };
}

/** Two Target Words are the same when they name the same entry in the same spelling. */
export function sameTarget(a: MinedSentenceTarget, b: MinedSentenceTarget): boolean {
  return a.entSeq === b.entSeq && a.spelling === b.spelling;
}

/** Whether this word of the sentence is one of the Target Words picked so far. */
export function isPicked(targets: readonly MinedSentenceTarget[], token: StoryToken): boolean {
  return canPick(token) && targets.some((t) => sameTarget(t, targetFor(token)));
}

/**
 * The Target Words after the Learner clicks a word: it is added at the end (the
 * order picked is the order kept), or removed if it was already one. A word that
 * cannot be a Target Word changes nothing.
 */
export function togglePick(targets: readonly MinedSentenceTarget[], token: StoryToken): MinedSentenceTarget[] {
  if (!canPick(token)) return [...targets];
  const target = targetFor(token);
  return targets.some((t) => sameTarget(t, target))
    ? targets.filter((t) => !sameTarget(t, target))
    : [...targets, target];
}

/** The Target Words without one of them. */
export function withoutTarget(targets: readonly MinedSentenceTarget[], target: MinedSentenceTarget): MinedSentenceTarget[] {
  return targets.filter((t) => !sameTarget(t, target));
}
