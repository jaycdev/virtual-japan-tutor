import { describe, expect, it } from "vitest";

import type { StoryGrammarSpan, StorySentence, StoryToken } from "@vjt/api-client";

import {
  coveringSpan,
  grammarCue,
  holdSignal,
  menuOptions,
  saveableItem,
} from "./lookupMenu.ts";

function token(overrides: Partial<StoryToken> = {}): StoryToken {
  return {
    surface: "がっこう",
    start: 0,
    end: 4,
    reading: "がっこう",
    tag: "known",
    entSeq: 990101,
    showFurigana: false,
    ...overrides,
  } as StoryToken;
}

function span(overrides: Partial<StoryGrammarSpan> = {}): StoryGrammarSpan {
  return {
    start: 9,
    end: 13,
    grammarPointId: "12",
    isFocus: true,
    pattern: "～てしまう",
    meaning: "completing something; unfortunately doing",
    jlptLevel: "N4",
    ...overrides,
  } as StoryGrammarSpan;
}

describe("menuOptions", () => {
  it("an unlinked word: everything but Save to… reads the same reason", () => {
    const opts = menuOptions(token({ entSeq: undefined }), null, true, "Saved");
    expect(opts.map((o) => [o.id, o.enabled])).toEqual([
      ["dictionary", false],
      ["save", false],
      ["saveTo", false],
    ]);
    expect(opts[0]?.hint).toBe("This word did not match a dictionary entry");
  });

  it("a Grammar Span token adds Grammar and keeps Dictionary reachable", () => {
    const opts = menuOptions(token(), span(), true, "Saved");
    expect(opts.map((o) => o.id)).toEqual(["dictionary", "grammar", "save", "saveTo"]);
    expect(opts[1]?.hint).toBe("～てしまう: completing something; unfortunately doing");
  });

  it("a span token without its own entry can still save the Grammar Point", () => {
    const opts = menuOptions(token({ entSeq: undefined }), span(), true);
    expect(opts.find((o) => o.id === "save")?.enabled).toBe(true);
    expect(opts.find((o) => o.id === "dictionary")?.enabled).toBe(false);
  });

  it("Save waits for the Item Lists to load", () => {
    const opts = menuOptions(token(), null, false);
    expect(opts.find((o) => o.id === "save")?.enabled).toBe(false);
    expect(opts.find((o) => o.id === "saveTo")?.enabled).toBe(false);
    expect(opts.find((o) => o.id === "save")?.hint).toBe("Your Item Lists are still loading");
  });

  it("Save names the Default List", () => {
    const opts = menuOptions(token(), null, true, "Saved");
    expect(opts.find((o) => o.id === "save")?.hint).toBe("Save to Saved");
  });

  it("a phrase token with no entry of its own enables Dictionary, since the Phrase's entry opens (issue #97)", () => {
    const opts = menuOptions(token({ entSeq: undefined }), null, true, "Saved", false, undefined, true);
    expect(opts.find((o) => o.id === "dictionary")?.enabled).toBe(true);
    expect(opts.find((o) => o.id === "dictionary")?.hint).toBeUndefined();
    // Save still needs the word's own entry or a Grammar Span: a Phrase is not saved from here.
    expect(opts.find((o) => o.id === "save")?.enabled).toBe(false);
  });

  it("a failed phrase lookup dims Dictionary too", () => {
    const opts = menuOptions(token({ entSeq: undefined }), null, true, "Saved", true, undefined, true);
    expect(opts.find((o) => o.id === "dictionary")?.enabled).toBe(false);
  });

  it("a linked phrase word with its own entry gets its own Dictionary row, then the Phrase's (issue #97)", () => {
    const opts = menuOptions(token({ entSeq: 990106, surface: "頃" }), null, true, "Saved", false, undefined, true, false);
    expect(opts.map((o) => [o.id, o.label, o.enabled])).toEqual([
      ["dictionary", "Dictionary", true],
      ["phraseDictionary", "Phrase Dictionary", true],
      ["save", "Save", true],
      ["saveTo", "Save to…", true],
    ]);
  });

  it("a failed own lookup dims only the own Dictionary row, and a failed phrase lookup only the Phrase row (issue #97)", () => {
    const own = menuOptions(token({ entSeq: 990106 }), null, true, "Saved", true, undefined, true, false);
    expect(own.map((o) => [o.id, o.enabled])).toEqual([
      ["dictionary", false],
      ["phraseDictionary", true],
      ["save", true],
      ["saveTo", true],
    ]);
    const phrase = menuOptions(token({ entSeq: 990106 }), null, true, "Saved", false, undefined, true, true);
    expect(phrase.map((o) => [o.id, o.enabled])).toEqual([
      ["dictionary", true],
      ["phraseDictionary", false],
      ["save", true],
      ["saveTo", true],
    ]);
  });

  it("a phrase word with no entry of its own keeps one Dictionary row, which opens the Phrase (issue #97)", () => {
    const opts = menuOptions(token({ entSeq: undefined }), null, true, "Saved", false, undefined, true);
    expect(opts.map((o) => o.id)).toEqual(["dictionary", "save", "saveTo"]);
  });
});

describe("saveableItem", () => {
  it("prefers the token's own dictionary entry", () => {
    expect(saveableItem(token(), span())).toEqual({ kind: "vocabulary", ref: "990101" });
  });

  it("falls back to the Span's Grammar Point, then to nothing", () => {
    expect(saveableItem(token({ entSeq: undefined }), span())).toEqual({ kind: "grammar", ref: "12" });
    expect(saveableItem(token({ entSeq: undefined }), null)).toBeNull();
  });
});

describe("holdSignal", () => {
  it("a span token signals its Grammar Point", () => {
    expect(holdSignal(token(), span())).toEqual({ itemKind: "grammar", itemRef: "12", reason: "lookup" });
  });

  it("a plain token signals its dictionary entry, whatever its tag", () => {
    expect(holdSignal(token({ tag: "unknown" }), null)).toEqual({
      itemKind: "vocabulary",
      itemRef: "990101",
      reason: "lookup",
    });
  });

  it("an unlinked word signals nothing", () => {
    expect(holdSignal(token({ entSeq: undefined }), null)).toBeNull();
  });
});

describe("coveringSpan", () => {
  const sentence = {
    ja: "みせにいきました。",
    en: "I went to the shop.",
    tokens: [],
    grammarSpans: [span({ start: 2, end: 4 })],
    phrases: [],
  } as StorySentence;

  it("matches on overlapping codepoint ranges", () => {
    expect(coveringSpan(sentence, token({ start: 2, end: 3 }))).not.toBeNull();
    expect(coveringSpan(sentence, token({ start: 3, end: 5 }))).not.toBeNull();
    expect(coveringSpan(sentence, token({ start: 0, end: 2 }))).toBeNull(); // touching, not overlapping
    expect(coveringSpan(sentence, token({ start: 4, end: 7 }))).toBeNull();
  });
});

describe("grammarCue (issue #98 particles)", () => {
  const hint: NonNullable<StoryToken["grammarHint"]> = {
    grammarPointId: "7",
    pattern: "は",
    meaning: "topic marker",
    jlptLevel: "N5",
  };
  const particle = token({ surface: "は", entSeq: undefined, grammarHint: hint });
  const sentence = {
    ja: "x",
    en: "x",
    tokens: [],
    grammarSpans: [span({ start: 0, end: 2 })],
    phrases: [],
  } as StorySentence;

  it("cues a particle by its hint, with no span", () => {
    expect(grammarCue(particle, null)).toEqual(hint);
  });

  it("prefers a covering Grammar Span over a hint", () => {
    const covering = coveringSpan(sentence, particle);
    expect(grammarCue(particle, covering)).toBe(covering);
  });

  it("cues nothing for an unlinked word with no hint and no span", () => {
    expect(grammarCue(token({ entSeq: undefined }), null)).toBeNull();
  });

});
