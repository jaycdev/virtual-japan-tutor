import { describe, expect, it } from "vitest";
import { highlightTargets } from "./highlight.ts";

const spell = (...spellings: string[]) => spellings.map((spelling) => ({ spelling }));

describe("highlightTargets", () => {
  it("marks the mined spelling and leaves the rest of the sentence plain", () => {
    expect(highlightTargets("今日は学校に行く。", spell("学校"))).toEqual([
      { text: "今日は", target: false },
      { text: "学校", target: true },
      { text: "に行く。", target: false },
    ]);
  });

  it("marks every occurrence, not only the first", () => {
    expect(highlightTargets("人が人を見る", spell("人"))).toEqual([
      { text: "人", target: true },
      { text: "が", target: false },
      { text: "人", target: true },
      { text: "を見る", target: false },
    ]);
  });

  it("marks each Target Word in turn, whatever order they were picked in", () => {
    const parts = highlightTargets("猫が魚を食べる", spell("食べる", "猫"));
    expect(parts.filter((p) => p.target).map((p) => p.text)).toEqual(["猫", "食べる"]);
  });

  it("merges overlapping and touching occurrences into one run", () => {
    expect(highlightTargets("食べ物が好き", spell("食べ", "べ物", "好"))).toEqual([
      { text: "食べ物", target: true },
      { text: "が", target: false },
      { text: "好", target: true },
      { text: "き", target: false },
    ]);
  });

  it("marks the whole sentence when a Target Word is all of it", () => {
    expect(highlightTargets("ありがとう", spell("ありがとう"))).toEqual([{ text: "ありがとう", target: true }]);
  });

  it("marks nothing for a spelling the text no longer holds, or an empty one", () => {
    expect(highlightTargets("こんにちは", spell("学校", ""))).toEqual([{ text: "こんにちは", target: false }]);
    expect(highlightTargets("", spell("学校"))).toEqual([]);
  });

  it("always joins back to the sentence", () => {
    const text = "「それは、食べ物じゃない」と彼は言った。";
    const parts = highlightTargets(text, spell("食べ物", "言った", "それ"));
    expect(parts.map((p) => p.text).join("")).toBe(text);
  });
});
