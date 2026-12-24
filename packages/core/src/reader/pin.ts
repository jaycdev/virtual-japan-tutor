import type { StoryGrammarSpan, StoryPhrase, StorySentence, StoryToken, WeakSignalRequest } from "@vjt/api-client";
import { coveringSpan, grammarCue, type TokenRef } from "./lookupMenu.ts";
import { coveringPhrase, phraseText, type LookupKey } from "./marks.ts";

/**
 * Tap-to-select (issue #171), as pure state: which unit of a sentence a tap or a
 * step button pins. A null pin means "just the sentence".
 *
 * A unit is a Grammar Span, a Phrase, or a single word. Every token belongs to
 * at most one outer unit, and its tokens are next to each other.
 */

export type PinKind = "grammar" | "phrase" | "token";

/** The pinned unit; `index` is its anchor, the token that was tapped. */
export interface Pin extends TokenRef {
  kind: PinKind;
}

/** How long a unit stays pinned before its Lookup counts as a Weak Signal. */
export const PIN_SIGNAL_MS = 1500;

/** The Phrase covering a token; older payloads carry no phrases list at all. */
function phraseAt(sentence: StorySentence, token: StoryToken): StoryPhrase | null {
  return sentence.phrases?.length ? coveringPhrase(sentence, token) : null;
}

/**
 * A punctuation token: the tokeniser sends 。 、 「 」 as tokens of their own,
 * with no entry. The reader treats one like the space between words. ー and 々
 * are letters, so they are not punctuation.
 */
export function isPunctuation(token: StoryToken): boolean {
  return token.entSeq === undefined && /^[\p{P}\p{S}\s]+$/u.test(token.surface);
}

/**
 * The stops a tapped token offers, outer unit first. A Grammar Span claims the
 * word over a Phrase. Empty means there is nothing to show.
 */
export function pinLadder(sentence: StorySentence, index: number): PinKind[] {
  const token = sentence.tokens[index];
  if (!token || isPunctuation(token)) return [];
  const span = coveringSpan(sentence, token);
  const ladder: PinKind[] = [];
  if (span) ladder.push("grammar");
  else if (phraseAt(sentence, token)) ladder.push("phrase");
  // Under a span the cue is the span's own, so a hint alone adds no second stop.
  if (token.entSeq !== undefined || (span === null && grammarCue(token, span) !== null)) ladder.push("token");
  return ladder;
}

/**
 * The inclusive token range of a unit around `index`: the neighbours claimed by
 * the same span or Phrase. A Phrase that a span splits in two is two units, so
 * a highlight never runs over the span's words.
 */
function unitRange(sentence: StorySentence, index: number, kind: PinKind): { first: number; last: number } | null {
  if (!sentence.tokens[index]) return null;
  if (kind === "token") return { first: index, last: index };
  const claim = (at: number): StoryGrammarSpan | StoryPhrase | null => {
    const token = sentence.tokens[at];
    if (!token) return null;
    const span = coveringSpan(sentence, token);
    if (kind === "grammar") return span;
    return span ? null : phraseAt(sentence, token);
  };
  const owner = claim(index);
  if (!owner) return null;
  let first = index;
  let last = index;
  while (claim(first - 1) === owner) first -= 1;
  while (claim(last + 1) === owner) last += 1;
  return { first, last };
}

/** The pin after a tap: one step down the pinned unit's ladder, or the tapped word's outer unit. */
export function tapPin(sentences: StorySentence[], current: Pin | null, ref: TokenRef): Pin | null {
  const sentence = sentences[ref.sentence];
  if (!sentence?.tokens[ref.index]) return null;
  const at = { sentence: ref.sentence, index: ref.index };
  const ladder = pinLadder(sentence, ref.index);
  if (current && current.sentence === ref.sentence) {
    if (current.kind === "token") {
      if (current.index === ref.index) return null;
    } else {
      const range = unitRange(sentence, current.index, current.kind);
      if (range && ref.index >= range.first && ref.index <= range.last) {
        return ladder.includes("token") ? { ...at, kind: "token" } : null;
      }
    }
  }
  const kind = ladder[0];
  return kind ? { ...at, kind } : null;
}

/** The tokens a pin covers, for highlighting. */
export function pinnedTokens(sentence: StorySentence, pin: Pin): { first: number; last: number } | null {
  return unitRange(sentence, pin.index, pin.kind);
}

/** Every stop of a sentence for the step buttons, each anchored on its first token. */
export function pinUnits(sentence: StorySentence, sentenceIndex: number): Pin[] {
  const units: Pin[] = [];
  let index = 0;
  while (index < sentence.tokens.length) {
    const kind = pinLadder(sentence, index)[0];
    if (!kind) {
      index += 1;
      continue;
    }
    units.push({ sentence: sentenceIndex, index, kind });
    index = (unitRange(sentence, index, kind)?.last ?? index) + 1;
  }
  return units;
}

/** The stop before or after the pinned one, across sentences; null at either end of the Story. */
export function stepPin(sentences: StorySentence[], pin: Pin, delta: 1 | -1): Pin | null {
  const sentence = sentences[pin.sentence];
  if (!sentence?.tokens[pin.index]) return null;
  const units = pinUnits(sentence, pin.sentence);
  // A narrowed pin steps from its outer unit, so measure from that unit's start.
  const outer = pinLadder(sentence, pin.index)[0];
  const from = (outer && unitRange(sentence, pin.index, outer)?.first) ?? pin.index;
  const near = delta === 1 ? units.find((u) => u.index > pin.index) : units.filter((u) => u.index < from).pop();
  if (near) return near;
  for (let s = pin.sentence + delta; s >= 0 && s < sentences.length; s += delta) {
    const next = pinUnits(sentences[s]!, s);
    const unit = delta === 1 ? next[0] : next[next.length - 1];
    if (unit) return unit;
  }
  return null;
}

/** The Dictionary Entry a pin's Lookup loads; a Grammar Span and a hint-only particle have none. */
export function pinLookupKey(sentence: StorySentence, pin: Pin): LookupKey | null {
  const token = sentence.tokens[pin.index];
  if (!token) return null;
  if (pin.kind === "phrase") {
    const phrase = phraseAt(sentence, token);
    // The empty reading keys the Phrase's Lookup in the cache, as lookupKey does.
    return phrase ? { entSeq: phrase.entSeq, surface: phraseText(sentence, phrase), reading: "" } : null;
  }
  if (pin.kind === "token" && token.entSeq !== undefined) {
    return { entSeq: token.entSeq, surface: token.surface, reading: token.reading };
  }
  return null;
}

/** The Grammar Span a pin can open: a pinned Phrase has none by definition. */
export function pinGrammarSpan(sentence: StorySentence, pin: Pin): StoryGrammarSpan | null {
  const token = sentence.tokens[pin.index];
  if (!token || pin.kind === "phrase") return null;
  return coveringSpan(sentence, token);
}

/** The item of the unit shown: what Save files and what a Weak Signal is about (ADR 0011: a hint is none). */
export function pinItem(sentence: StorySentence, pin: Pin): { kind: "vocabulary" | "grammar"; ref: string } | null {
  if (pin.kind === "grammar") {
    const span = pinGrammarSpan(sentence, pin);
    return span ? { kind: "grammar", ref: span.grammarPointId } : null;
  }
  const key = pinLookupKey(sentence, pin);
  return key ? { kind: "vocabulary", ref: String(key.entSeq) } : null;
}

/** The Weak Signal for a unit that stayed pinned or had its window opened. */
export function pinSignal(sentence: StorySentence, pin: Pin): WeakSignalRequest | null {
  const item = pinItem(sentence, pin);
  return item ? { itemKind: item.kind, itemRef: item.ref, reason: "lookup" } : null;
}
