import { describe, expect, it, vi } from "vitest";
import taberuData from "../test/fixtures/taberu.__data.json";
import { extractWordFacts, fetchWordFacts, parseWordPageUrl, WordPageError, wordDataPath } from "./wordPage.ts";

// A recorded __data.json of MaruMori's page for 食べる
// (https://marumori.io/dictionary/vocabulary/37438/__data.json?form=食べる), kept to what the
// Companion reads: its ids and spellings. The meanings, definitions and progress it came
// with are not in the fixture.
const taberu: unknown = taberuData;

describe("parseWordPageUrl", () => {
  it("takes the key and the query from a vocabulary page", () => {
    expect(parseWordPageUrl("https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B")).toEqual({
      key: "37438",
      search: "?form=%E9%A3%9F%E3%81%B9%E3%82%8B",
    });
    expect(parseWordPageUrl("https://marumori.io/dictionary/vocabulary/37438")).toEqual({ key: "37438", search: "" });
    expect(parseWordPageUrl("https://marumori.io/dictionary/vocabulary/37438/")).toEqual({ key: "37438", search: "" });
  });

  it("ignores every other page, host and address", () => {
    for (const href of [
      "https://marumori.io/",
      "https://marumori.io/dictionary/kanji/37438",
      "https://marumori.io/dictionary/vocabulary",
      "https://marumori.io/dictionary/vocabulary/37438/extra",
      "https://marumori.io/dictionary/vocabulary/37438/__data.json",
      "https://example.com/dictionary/vocabulary/37438",
      "not a url",
      "",
    ]) {
      expect(parseWordPageUrl(href), href).toBeNull();
    }
  });
});

describe("wordDataPath", () => {
  it("is the page's own data route with its query kept as it was", () => {
    expect(wordDataPath({ key: "37438", search: "?form=%E9%A3%9F%E3%81%B9%E3%82%8B" })).toBe(
      "/dictionary/vocabulary/37438/__data.json?form=%E9%A3%9F%E3%81%B9%E3%82%8B",
    );
    expect(wordDataPath({ key: "37438", search: "" })).toBe("/dictionary/vocabulary/37438/__data.json");
  });
});

describe("extractWordFacts", () => {
  it("reads the JMdict id, MaruMori's key, the shown form and the spellings of 食べる", () => {
    expect(extractWordFacts(taberu)).toEqual({
      entSeq: 1358280,
      key: "37438",
      currentForm: "食べる",
      spellings: ["食べる", "喰べる", "たべる"],
    });
  });

  it("finds the entry whichever node of the payload carries it", () => {
    const payload = taberu as { nodes: unknown[] };
    const reordered = { ...payload, nodes: [payload.nodes[3], ...payload.nodes.slice(0, 3)] };
    expect(extractWordFacts(reordered)?.entSeq).toBe(1358280);
  });

  it("does not read anything the fixture does not hold, such as a definition", () => {
    // The fixture has no definitions to read; the facts have no field a definition could land in.
    expect(Object.keys(extractWordFacts(taberu) ?? {}).sort()).toEqual(["currentForm", "entSeq", "key", "spellings"]);
  });

  it("is null for a payload that is not a word's", () => {
    expect(extractWordFacts(null)).toBeNull();
    expect(extractWordFacts("text")).toBeNull();
    expect(extractWordFacts({})).toBeNull();
    expect(extractWordFacts({ nodes: "no" })).toBeNull();
    expect(extractWordFacts({ nodes: [null, { type: "data" }, { type: "data", data: [] }] })).toBeNull();
    expect(extractWordFacts({ nodes: [{ type: "data", data: [{ seoData: 1 }, { title: 2 }, "x"] }] })).toBeNull();
    expect(extractWordFacts({ nodes: [{ type: "error", error: { message: "Not found" } }] })).toBeNull();
  });

  it("is null when the id is not a JMdict entry number", () => {
    const withId = (id: unknown) => ({ nodes: [{ type: "data", data: [{ vocabulary: 1 }, { id: 2 }, id] }] });
    expect(extractWordFacts(withId("1358280"))?.entSeq).toBe(1358280);
    for (const bad of ["", "abc", "13.5", "-4", "0", "99999999999999999999", 1358280, null]) {
      expect(extractWordFacts(withId(bad)), String(bad)).toBeNull();
    }
  });

  it("copes with an entry that has no forms and no current form", () => {
    const payload = { nodes: [{ type: "data", data: [{ vocabulary: 1 }, { id: 2 }, "1000"] }] };
    expect(extractWordFacts(payload)).toEqual({ entSeq: 1000, key: null, currentForm: null, spellings: [] });
  });
});

describe("fetchWordFacts", () => {
  const page = { key: "37438", search: "?form=a" };

  it("asks MaruMori for the page's data route, with the Learner's own session", async () => {
    const fetchImpl = vi.fn(async () => Response.json(taberu));
    const facts = await fetchWordFacts(fetchImpl, page);
    expect(facts?.entSeq).toBe(1358280);
    expect(fetchImpl).toHaveBeenCalledWith("/dictionary/vocabulary/37438/__data.json?form=a", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  });

  it("fails with the status when MaruMori does not answer well", async () => {
    const fetchImpl = async () => new Response("no", { status: 404 });
    await expect(fetchWordFacts(fetchImpl, page)).rejects.toEqual(new WordPageError(404));
  });

  it("is null when the answer is not JSON", async () => {
    const fetchImpl = async () => new Response("<html></html>");
    expect(await fetchWordFacts(fetchImpl, page)).toBeNull();
  });
});
