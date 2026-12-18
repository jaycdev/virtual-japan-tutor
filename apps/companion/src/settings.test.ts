import { describe, expect, it, vi } from "vitest";
import {
  languageLabel,
  promptForToken,
  readLanguage,
  readShowBeforeAnswer,
  say,
  sayRuby,
  writeLanguage,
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

describe("the Device Token prompt", () => {
  it("is the browser's own prompt, in the Learner's language", () => {
    const prompt = vi.fn().mockReturnValue("abc");
    expect(promptForToken({ prompt }, "ja")).toBe("abc");
    expect(prompt).toHaveBeenCalledWith("設定の「接続済みデバイス」で作ったデバイストークンを貼り付けてください。", "");
  });

  it("is null when cancelled", () => {
    expect(promptForToken({ prompt: () => null }, "en")).toBeNull();
  });
});
