import { describe, expect, it } from "vitest";
import {
  MAX_SENTENCE_LENGTH,
  MAX_SOURCE_LENGTH,
  buildSentenceForm,
  sentenceLength,
} from "./sentenceForm.ts";

const TARGETS = [{ entSeq: 1223615, spelling: "暑い" }];

describe("the Mined Sentence form", () => {
  it("carries the text, the Source and the Target Words as a JSON string", () => {
    const form = buildSentenceForm({ text: "今日は暑い。", source: "Some Game", targets: TARGETS });
    expect(form.get("text")).toBe("今日は暑い。");
    expect(form.get("source")).toBe("Some Game");
    expect(JSON.parse(form.get("targets") as string)).toEqual(TARGETS);
  });

  it("sends the flags as the strings the server reads, false unless asked", () => {
    const plain = buildSentenceForm({ text: "a", source: "", targets: TARGETS });
    expect(plain.get("merge")).toBe("false");
    expect(plain.get("replaceSnapshot")).toBe("false");
    expect(plain.get("replaceVoiceClip")).toBe("false");

    const merged = buildSentenceForm({
      text: "a",
      source: "",
      targets: TARGETS,
      merge: true,
      replaceSnapshot: true,
      replaceVoiceClip: true,
    });
    expect(merged.get("merge")).toBe("true");
    expect(merged.get("replaceSnapshot")).toBe("true");
    expect(merged.get("replaceVoiceClip")).toBe("true");
  });

  it("attaches the Snapshot and the Voice Clip only when there are ones", () => {
    const none = buildSentenceForm({ text: "a", source: "", targets: TARGETS });
    expect(none.has("snapshot")).toBe(false);
    expect(none.has("voiceClip")).toBe(false);

    const both = buildSentenceForm({
      text: "a",
      source: "",
      targets: TARGETS,
      snapshot: new Blob([new Uint8Array([1, 2])], { type: "image/webp" }),
      voiceClip: new Blob([new Uint8Array([3])], { type: "audio/ogg" }),
    });
    const snapshot = both.get("snapshot") as Blob;
    const voice = both.get("voiceClip") as Blob;
    expect([snapshot.size, snapshot.type]).toEqual([2, "image/webp"]);
    expect([voice.size, voice.type]).toEqual([1, "audio/ogg"]);
  });
});

describe("the length of a sentence", () => {
  it("counts characters the way the server does, not UTF-16 units", () => {
    expect(sentenceLength("今日は")).toBe(3);
    // One character outside the BMP is two UTF-16 units but one character.
    expect(sentenceLength("𠮷野家")).toBe(3);
    expect("𠮷野家".length).toBe(4);
  });

  it("states the server's limits", () => {
    expect(MAX_SENTENCE_LENGTH).toBe(200);
    expect(MAX_SOURCE_LENGTH).toBe(100);
  });
});
