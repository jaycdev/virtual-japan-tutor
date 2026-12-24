import { describe, expect, it } from "vitest";

import type { StoryGrammarSpan, StoryPhrase, StorySentence, StoryToken } from "@vjt/api-client";

import {
  isPunctuation,
  PIN_SIGNAL_MS,
  pinGrammarSpan,
  pinItem,
  pinLadder,
  pinLookupKey,
  pinnedTokens,
  pinSignal,
  pinUnits,
  stepPin,
  tapPin,
  type Pin,
} from "./pin.ts";

type Word = [surface: string, extra?: Partial<StoryToken>];

/** A sentence from its words, with codepoint offsets computed. */
function sentence(words: Word[], spans: StoryGrammarSpan[] = [], phrases?: StoryPhrase[]): StorySentence {
  let at = 0;
  const tokens = words.map(([surface, extra]) => {
    const start = at;
    at += Array.from(surface).length;
    return { surface, start, end: at, reading: `${surface}-r`, tag: "new", showFurigana: false, ...extra } as StoryToken;
  });
  return {
    ja: words.map(([surface]) => surface).join(""),
    tokens,
    grammarSpans: spans,
    phrases,
  } as StorySentence;
}

const span = (start: number, end: number, grammarPointId = "12"): StoryGrammarSpan =>
  ({ start, end, grammarPointId, isFocus: false, pattern: "～p", meaning: "m" }) as StoryGrammarSpan;
const phrase = (start: number, end: number, entSeq = 500): StoryPhrase => ({ start, end, entSeq }) as StoryPhrase;
const hint = { pattern: "は", meaning: "topic" } as StoryToken["grammarHint"];

const pin = (sentenceIndex: number, index: number, kind: Pin["kind"]): Pin => ({ sentence: sentenceIndex, index, kind });

// 𠮟(0) この(1-3) 頃(3) は(4) 食べ(5-7) て(7) しまう(8-11) 。(11)
// The first word is one codepoint but two UTF-16 units.
const main = sentence(
  [
    ["𠮟", { entSeq: 1 }],
    ["この", { entSeq: 2 }],
    ["頃"],
    ["は", { grammarHint: hint }],
    ["食べ", { entSeq: 3 }],
    ["て", { grammarHint: hint }],
    ["しまう"],
    ["。"],
  ],
  [span(5, 11)],
  [phrase(1, 4)],
);
const empty = sentence([["。"], ["」"]], [], []);
const last = sentence([["猫", { entSeq: 9 }]], [], []);
const story = [main, empty, last];

describe("pinLadder", () => {
  it("orders the outer unit before the word", () => {
    expect(pinLadder(main, 0)).toEqual(["token"]);
    expect(pinLadder(main, 1)).toEqual(["phrase", "token"]);
    expect(pinLadder(main, 2)).toEqual(["phrase"]);
    expect(pinLadder(main, 3)).toEqual(["token"]);
    expect(pinLadder(main, 4)).toEqual(["grammar", "token"]);
    expect(pinLadder(main, 6)).toEqual(["grammar"]);
    expect(pinLadder(main, 7)).toEqual([]);
  });

  it("leaves a hint-only word under a span at the span", () => {
    expect(pinLadder(main, 5)).toEqual(["grammar"]);
  });

  it("keeps a hint-only particle's own stop inside a Phrase", () => {
    const s = sentence([["と", { grammarHint: hint }], ["いう"]], [], [phrase(0, 3)]);
    expect(pinLadder(s, 0)).toEqual(["phrase", "token"]);
  });

  it("lets a span claim a word over a Phrase", () => {
    const s = sentence([["この", { entSeq: 2 }], ["頃"]], [span(2, 3)], [phrase(0, 3)]);
    expect(pinLadder(s, 1)).toEqual(["grammar"]);
    expect(pinLadder(s, 0)).toEqual(["phrase", "token"]);
  });

  it("tolerates a bad index and a payload without phrases", () => {
    expect(pinLadder(main, -1)).toEqual([]);
    expect(pinLadder(main, 99)).toEqual([]);
    expect(pinLadder(sentence([["猫", { entSeq: 9 }]]), 0)).toEqual(["token"]);
  });
});

describe("punctuation tokens", () => {
  const word = (surface: string, extra?: Partial<StoryToken>) => sentence([[surface, extra]]).tokens[0]!;

  it("is punctuation, symbols and space without an entry, never letters", () => {
    for (const surface of ["。", "、", "「", "」", "！", "？", "…", "・", "〜", "　", "。」"]) {
      expect(isPunctuation(word(surface)), surface).toBe(true);
    }
    for (const surface of ["ー", "々", "〆", "猫", "は", "A", "1", "そうー", ""]) {
      expect(isPunctuation(word(surface)), surface).toBe(false);
    }
    expect(isPunctuation(word("・", { entSeq: 1 }))).toBe(false);
  });

  it("has no stops, even inside a Grammar Span or a Phrase", () => {
    const spanned = sentence([["て"], ["、"], ["も"]], [span(0, 3)]);
    expect(pinLadder(spanned, 1)).toEqual([]);
    const phrased = sentence([["この", { entSeq: 2 }], ["・"], ["頃"]], [], [phrase(0, 4)]);
    expect(pinLadder(phrased, 1)).toEqual([]);
    expect(tapPin([spanned], null, { sentence: 0, index: 1 })).toBeNull();
    expect(tapPin([spanned], pin(0, 0, "grammar"), { sentence: 0, index: 1 })).toBeNull();
  });

  it("never anchors a unit, and does not split one that runs across it", () => {
    const s = sentence([["「"], ["て"], ["、"], ["も"], ["」"]], [span(0, 4)]);
    expect(pinUnits(s, 0)).toEqual([pin(0, 1, "grammar")]);
    expect(pinnedTokens(s, pin(0, 3, "grammar"))).toEqual({ first: 0, last: 3 });
    const p = sentence([["この", { entSeq: 2 }], ["・"], ["頃"], ["。"]], [], [phrase(0, 4)]);
    expect(pinUnits(p, 0)).toEqual([pin(0, 0, "phrase")]);
    expect(pinnedTokens(p, pin(0, 2, "phrase"))).toEqual({ first: 0, last: 2 });
  });
});

describe("tapPin", () => {
  it("pins the outer unit, then the word, then the sentence", () => {
    const first = tapPin(story, null, { sentence: 0, index: 1 });
    expect(first).toEqual(pin(0, 1, "phrase"));
    const second = tapPin(story, first, { sentence: 0, index: 1 });
    expect(second).toEqual(pin(0, 1, "token"));
    expect(tapPin(story, second, { sentence: 0, index: 1 })).toBeNull();
  });

  it("narrows to another word of the pinned unit", () => {
    expect(tapPin(story, pin(0, 6, "grammar"), { sentence: 0, index: 4 })).toEqual(pin(0, 4, "token"));
    // No rung below the unit for this word, so the pin lets go.
    expect(tapPin(story, pin(0, 1, "phrase"), { sentence: 0, index: 2 })).toBeNull();
    expect(tapPin(story, pin(0, 4, "grammar"), { sentence: 0, index: 5 })).toBeNull();
  });

  it("starts fresh from a narrowed pin, even within the same unit", () => {
    expect(tapPin(story, pin(0, 1, "token"), { sentence: 0, index: 2 })).toEqual(pin(0, 2, "phrase"));
  });

  it("starts fresh on another unit or sentence", () => {
    expect(tapPin(story, pin(0, 1, "phrase"), { sentence: 0, index: 4 })).toEqual(pin(0, 4, "grammar"));
    expect(tapPin(story, pin(0, 0, "token"), { sentence: 2, index: 0 })).toEqual(pin(2, 0, "token"));
  });

  it("selects the sentence for nothing to show or a bad ref", () => {
    expect(tapPin(story, pin(0, 0, "token"), { sentence: 0, index: 7 })).toBeNull();
    expect(tapPin(story, null, { sentence: 9, index: 0 })).toBeNull();
    expect(tapPin(story, null, { sentence: 0, index: 99 })).toBeNull();
  });
});

describe("pinnedTokens", () => {
  it("covers the unit, counting offsets in codepoints", () => {
    expect(pinnedTokens(main, pin(0, 2, "phrase"))).toEqual({ first: 1, last: 2 });
    expect(pinnedTokens(main, pin(0, 5, "grammar"))).toEqual({ first: 4, last: 6 });
    expect(pinnedTokens(main, pin(0, 4, "token"))).toEqual({ first: 4, last: 4 });
    expect(pinnedTokens(main, pin(0, 99, "token"))).toBeNull();
  });

  it("splits a Phrase a span cuts through", () => {
    const s = sentence([["あ"], ["い"], ["う"]], [span(1, 2)], [phrase(0, 3)]);
    expect(pinnedTokens(s, pin(0, 0, "phrase"))).toEqual({ first: 0, last: 0 });
    expect(pinUnits(s, 0)).toEqual([pin(0, 0, "phrase"), pin(0, 1, "grammar"), pin(0, 2, "phrase")]);
  });

  it("keeps two adjacent spans apart", () => {
    const s = sentence([["あ"], ["い"]], [span(0, 1, "1"), span(1, 2, "2")]);
    expect(pinnedTokens(s, pin(0, 1, "grammar"))).toEqual({ first: 1, last: 1 });
  });
});

describe("pinUnits and stepPin", () => {
  it("lists every stop once, skipping words with nothing to show", () => {
    expect(pinUnits(main, 0)).toEqual([pin(0, 0, "token"), pin(0, 1, "phrase"), pin(0, 3, "token"), pin(0, 4, "grammar")]);
    expect(pinUnits(empty, 1)).toEqual([]);
  });

  it("steps unit by unit, counting a narrowed pin as its outer unit", () => {
    expect(stepPin(story, pin(0, 0, "token"), 1)).toEqual(pin(0, 1, "phrase"));
    expect(stepPin(story, pin(0, 2, "phrase"), 1)).toEqual(pin(0, 3, "token"));
    expect(stepPin(story, pin(0, 2, "phrase"), -1)).toEqual(pin(0, 0, "token"));
    expect(stepPin(story, pin(0, 6, "token"), -1)).toEqual(pin(0, 3, "token"));
  });

  it("crosses into neighbouring sentences, past empty ones", () => {
    expect(stepPin(story, pin(0, 4, "token"), 1)).toEqual(pin(2, 0, "token"));
    expect(stepPin(story, pin(2, 0, "token"), -1)).toEqual(pin(0, 4, "grammar"));
  });

  it("stops at both ends of the Story", () => {
    expect(stepPin(story, pin(0, 0, "token"), -1)).toBeNull();
    expect(stepPin(story, pin(2, 0, "token"), 1)).toBeNull();
    expect(stepPin(story, pin(9, 0, "token"), 1)).toBeNull();
    expect(stepPin(story, pin(0, 99, "token"), -1)).toBeNull();
  });
});

describe("what a pin looks up, saves and signals", () => {
  it("a Phrase is itself", () => {
    const p = pin(0, 2, "phrase");
    expect(pinLookupKey(main, p)).toEqual({ entSeq: 500, surface: "この頃", reading: "" });
    expect(pinGrammarSpan(main, p)).toBeNull();
    expect(pinItem(main, p)).toEqual({ kind: "vocabulary", ref: "500" });
  });

  it("a Grammar Span is its Grammar Point", () => {
    const p = pin(0, 4, "grammar");
    expect(pinLookupKey(main, p)).toBeNull();
    expect(pinGrammarSpan(main, p)?.grammarPointId).toBe("12");
    expect(pinSignal(main, p)).toEqual({ itemKind: "grammar", itemRef: "12", reason: "lookup" });
  });

  it("a word is its own entry, and can still open its span", () => {
    const p = pin(0, 4, "token");
    expect(pinLookupKey(main, p)).toEqual({ entSeq: 3, surface: "食べ", reading: "食べ-r" });
    expect(pinGrammarSpan(main, p)?.grammarPointId).toBe("12");
    expect(pinSignal(main, p)).toEqual({ itemKind: "vocabulary", itemRef: "3", reason: "lookup" });
  });

  it("a hint-only particle has none of them", () => {
    const p = pin(0, 3, "token");
    expect(pinLookupKey(main, p)).toBeNull();
    expect(pinGrammarSpan(main, p)).toBeNull();
    expect(pinItem(main, p)).toBeNull();
    expect(pinSignal(main, p)).toBeNull();
  });

  it("tolerates a bad index and a payload without phrases", () => {
    const p = pin(0, 99, "token");
    expect(pinLookupKey(main, p)).toBeNull();
    expect(pinGrammarSpan(main, p)).toBeNull();
    expect(pinSignal(main, p)).toBeNull();
    expect(pinItem(sentence([["猫", { entSeq: 9 }]]), pin(0, 0, "phrase"))).toBeNull();
  });

  it("signals after a second and a half", () => {
    expect(PIN_SIGNAL_MS).toBe(1500);
  });
});
