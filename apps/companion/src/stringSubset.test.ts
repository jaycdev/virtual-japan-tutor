import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { strings } from "@vjt/core";
import { companionSources, pickStrings, usedKeys } from "./stringSubset.ts";

describe("the string subset", () => {
  const table = { "a.one": 1, "a.two": 2, "b.three": 3 };

  it("finds the table keys a source uses, and only those", () => {
    const source = `say(language, "a.two"); const url = "marumori.io"; const other = "x.y"; const k = "b.three";`;
    expect(usedKeys([source], table)).toEqual(["a.two", "b.three"]);
  });

  it("cuts the table down to the keys, in the table's order", () => {
    expect(pickStrings(table, ["b.three", "a.one"])).toEqual({ "a.one": 1, "b.three": 3 });
    expect(Object.keys(pickStrings(table, ["b.three", "a.one"]))).toEqual(["a.one", "b.three"]);
  });

  it("covers every line the Companion says, and leaves out the other apps'", () => {
    const keys = usedKeys(companionSources(join(import.meta.dirname)), strings);
    for (const key of [
      "companion.noMined",
      "companion.needsToken",
      "companion.menuLanguage",
      "mining.sectionTitle",
      "mining.deleteBody",
      "mining.voiceClipPlay",
      "mining.snapshotCloseAria",
    ]) {
      expect(keys, key).toContain(key);
    }
    expect(keys).not.toContain("nav.mining");
    expect(keys.length).toBeLessThan(60);
  });

  it("does not read the tests, whose quotations are not the Companion's", () => {
    const sources = companionSources(join(import.meta.dirname));
    expect(sources.some((source) => source.includes("usedKeys([source], table)"))).toBe(false);
  });
});
