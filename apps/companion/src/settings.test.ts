import { describe, expect, it } from "vitest";
import {
  languageLabel,
  readLanguage,
  readPreload,
  readShowBeforeAnswer,
  say,
  sayRuby,
  writeLanguage,
  writePreload,
  writeShowBeforeAnswer,
} from "./settings.ts";
import { fakeGm } from "./test/fakeGm.ts";

describe("the Interface Language", () => {
  it("is English until the Learner chooses another", async () => {
    expect(await readLanguage(fakeGm())).toBe("en");
  });

  it("is kept in the manager's storage, in each of its three forms", async () => {
    const gm = fakeGm();
    for (const language of ["ja", "ja-furigana", "en"] as const) {
      await writeLanguage(gm, language);
      expect(gm.store.get("language")).toBe(language);
      expect(await readLanguage(gm)).toBe(language);
    }
  });

  it("falls back to English for a stored value it does not know", async () => {
    expect(await readLanguage(fakeGm({ language: "klingon" }))).toBe("en");
  });

  it("is named in itself, as the web app's picker names it", () => {
    expect(languageLabel("en")).toBe("English");
    expect(languageLabel("ja")).toBe("日本語");
    expect(languageLabel("ja-furigana")).toBe("日本語（ふりがな）");
  });

  it("says each table entry in that language, with readings only for ja-furigana", () => {
    expect(say("en", "companion.noMined")).toBe("No mined sentences");
    expect(say("ja", "companion.noMined")).toBe("採集した文はありません");
    expect(say("ja-furigana", "companion.noMined")).toBe("採集した文はありません");
    expect(sayRuby("en", "companion.noMined")).toEqual([{ text: "No mined sentences" }]);
    expect(sayRuby("ja-furigana", "companion.noMined")[0]).toEqual({ text: "採集", ruby: "さいしゅう" });
    expect(sayRuby("ja", "companion.noMined").every((segment) => segment.ruby === undefined)).toBe(true);
  });
});

describe("showing the panel before answering", () => {
  it("is off until chosen, and kept once chosen", async () => {
    const gm = fakeGm();
    expect(await readShowBeforeAnswer(gm)).toBe(false);
    await writeShowBeforeAnswer(gm, true);
    expect(await readShowBeforeAnswer(gm)).toBe(true);
    await writeShowBeforeAnswer(gm, false);
    expect(await readShowBeforeAnswer(gm)).toBe(false);
  });
});

describe("preloading Mined Sentences", () => {
  it("is on until switched off, so a Companion that stored nothing for it preloads", async () => {
    const gm = fakeGm({ deviceToken: "t", language: "ja", showBeforeAnswer: "1" });
    expect(await readPreload(gm)).toBe(true);
    // Reading it stores nothing, and leaves the older values as they were.
    expect(Object.fromEntries(gm.store)).toEqual({ deviceToken: "t", language: "ja", showBeforeAnswer: "1" });
  });

  it("is kept once chosen, off as well as on", async () => {
    const gm = fakeGm();
    await writePreload(gm, false);
    expect(gm.store.get("preloadMinedSentences")).toBe("0");
    expect(await readPreload(gm)).toBe(false);
    await writePreload(gm, true);
    expect(await readPreload(gm)).toBe(true);
  });
});
