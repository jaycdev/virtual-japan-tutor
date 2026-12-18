import type { StoryToken } from "@vjt/api-client";
import { describe, expect, it } from "vitest";
import { MAX_TARGET_WORDS, canPick, isPicked, sameTarget, targetFor, togglePick, withoutTarget } from "./targets.ts";

const token = (surface: string, entSeq?: number): StoryToken => ({
  surface,
  start: 0,
  end: surface.length,
  tag: "unknown",
  showFurigana: false,
  ...(entSeq === undefined ? {} : { entSeq }),
});

describe("Target Words", () => {
  it("lets only a word linked to a dictionary entry be picked", () => {
    expect(canPick(token("学校", 1001))).toBe(true);
    expect(canPick(token("。"))).toBe(false);
  });

  it("takes the entry and the spelling as it stands in the sentence", () => {
    // The surface, not the dictionary form: 食べた is mined as 食べた.
    expect(targetFor({ ...token("食べた", 1002), dictionary: "食べる" } as StoryToken & { entSeq: number })).toEqual({
      entSeq: 1002,
      spelling: "食べた",
    });
  });

  it("adds a picked word at the end and takes it back on a second click", () => {
    const school = token("学校", 1001);
    const go = token("行く", 1003);
    const one = togglePick([], school);
    expect(one).toEqual([{ entSeq: 1001, spelling: "学校" }]);
    const two = togglePick(one, go);
    expect(two.map((t) => t.spelling)).toEqual(["学校", "行く"]);
    expect(isPicked(two, school)).toBe(true);
    expect(togglePick(two, school).map((t) => t.spelling)).toEqual(["行く"]);
  });

  it("ignores a click on a word that cannot be a Target Word", () => {
    const targets = [{ entSeq: 1001, spelling: "学校" }];
    expect(togglePick(targets, token("。"))).toEqual(targets);
    expect(isPicked(targets, token("。"))).toBe(false);
  });

  it("tells the same entry in a different spelling apart", () => {
    expect(sameTarget({ entSeq: 1, spelling: "行く" }, { entSeq: 1, spelling: "いく" })).toBe(false);
    expect(withoutTarget([{ entSeq: 1, spelling: "行く" }, { entSeq: 1, spelling: "いく" }], { entSeq: 1, spelling: "いく" })).toEqual([
      { entSeq: 1, spelling: "行く" },
    ]);
  });

  it("knows the most a sentence can have", () => {
    expect(MAX_TARGET_WORDS).toBe(50);
  });
});
