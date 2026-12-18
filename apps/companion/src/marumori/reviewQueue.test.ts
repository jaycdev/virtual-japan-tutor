import { describe, expect, it, vi } from "vitest";
import queue from "../test/fixtures/reviews.queue.json";
import { createReviewQueue, decodeReviewQueue, matchQuestionText, queueUrl } from "./reviewQueue.ts";

// The queue is a trimmed copy of what MaruMori's API answers: only the fields the Companion
// may read (ADR 0002). A real answer carries much more, which decoding must drop.

describe("decoding the review queue", () => {
  it("keeps the vocabulary items' ids and spellings and nothing else", () => {
    const words = decodeReviewQueue(queue);
    expect(words).toHaveLength(5);
    expect(words[0]).toEqual({
      entSeq: 1358280,
      key: "37438",
      currentForm: "食べる",
      spellings: ["食べる", "喰べる", "たべる"],
    });
  });

  it("leaves kanji items out", () => {
    expect(decodeReviewQueue(queue).some((word) => word.entSeq === 99)).toBe(false);
  });

  it("drops every field it does not read, even when MaruMori sends content", () => {
    const rich = {
      reviews: [
        {
          _id: "Vocabulary/5",
          _key: "5",
          id: "55",
          allKana: ["あ"],
          allKanji: [],
          allForms: [{ text: "あ", main: true, meanings: ["a definition"] }],
          currentForm: { _id: "VocabularyForms/5", form: "あ", reading: "x" },
          meaning_story: "a story",
          definitions: ["a definition"],
          progress: { level: 3 },
        },
      ],
    };
    const [word] = decodeReviewQueue(rich);
    expect(JSON.stringify(word)).not.toMatch(/story|definition|progress|level|reading/);
    expect(Object.keys(word ?? {}).sort()).toEqual(["currentForm", "entSeq", "key", "spellings"]);
  });

  it("reads spellings given as plain strings or as objects, and takes a numeric id", () => {
    const [word] = decodeReviewQueue({
      reviews: [{ _id: "Vocabulary/9", id: 77, allKana: [{ text: "う" }], allKanji: ["卯"], allForms: [{ form: "卯" }] }],
    });
    expect(word).toMatchObject({ entSeq: 77, key: null, currentForm: null, spellings: ["卯", "う"] });
  });

  it("skips items without a JMdict number, and never throws on another shape", () => {
    expect(decodeReviewQueue({ reviews: [{ _id: "Vocabulary/1", id: "abc" }, { _id: "Vocabulary/2" }, null, 4] })).toEqual([]);
    for (const payload of [null, undefined, "x", 4, [], {}, { reviews: "no" }]) expect(decodeReviewQueue(payload)).toEqual([]);
  });
});

describe("matching a question's text", () => {
  const words = decodeReviewQueue(queue);

  it("finds the one entry whose spelling is shown, once even when queued twice", () => {
    expect(matchQuestionText(words, "食べる")).toEqual({ status: "found", entSeq: 1358280 });
  });

  it("finds an entry by a spelling it has but is not showing", () => {
    expect(matchQuestionText(words, "たべる")).toEqual({ status: "found", entSeq: 1358280 });
    expect(matchQuestionText(words, "ありがとう")).toEqual({ status: "found", entSeq: 1000003 });
  });

  it("prefers the item shown in that spelling over one that only has it", () => {
    const shown = decodeReviewQueue({
      reviews: [
        { _id: "Vocabulary/1", id: "1", currentForm: { form: "はし" }, allKana: ["はし"] },
        { _id: "Vocabulary/2", id: "2", currentForm: { form: "橋" }, allKana: ["はし"] },
      ],
    });
    expect(matchQuestionText(shown, "はし")).toEqual({ status: "found", entSeq: 1 });
  });

  it("says ambiguous when two entries share the text, and none when no entry has it", () => {
    expect(matchQuestionText(words, "はし")).toEqual({ status: "ambiguous" });
    expect(matchQuestionText(words, "ぞう")).toEqual({ status: "none" });
    expect(matchQuestionText(words, "   ")).toEqual({ status: "none" });
  });

  it("does not match a kanji item", () => {
    expect(matchQuestionText(words, "食")).toEqual({ status: "none" });
  });
});

describe("the queue's address", () => {
  it("is the session's reviews, narrowed to the study list the page works through", () => {
    expect(queueUrl("")).toBe("https://api.marumori.io/session/reviews");
    expect(queueUrl("?studyListKey=abc123&x=1")).toBe("https://api.marumori.io/session/reviews?studyListKey=abc123");
  });
});

describe("reading the queue", () => {
  const answering = (...bodies: unknown[]) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    let n = 0;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, ...(init ? { init } : {}) });
      const body = bodies[Math.min(n++, bodies.length - 1)];
      return body instanceof Response ? body : Response.json(body);
    });
    return { fetchImpl, calls };
  };

  it("reads it once, with the Learner's session, and finds words in it", async () => {
    const { fetchImpl, calls } = answering(queue);
    const reviews = createReviewQueue(fetchImpl, "?studyListKey=k");
    expect(await reviews.entSeqFor("食べる", "vocabulary|食べる|meaning")).toBe(1358280);
    expect(await reviews.entSeqFor("ありがとう", "vocabulary|ありがとう|meaning")).toBe(1000003);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.marumori.io/session/reviews?studyListKey=k");
    expect(calls[0]?.init?.credentials).toBe("include");
  });

  it("reads it again for a word it does not have, but only once for that question", async () => {
    const grown = { reviews: [...queue.reviews, { _id: "Vocabulary/7", id: "7000", allKanji: ["猫"], allKana: ["ねこ"] }] };
    const { fetchImpl } = answering(queue, grown);
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.entSeqFor("猫", "vocabulary|猫|meaning")).toBe(7000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    expect(await reviews.entSeqFor("犬", "vocabulary|犬|meaning")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(await reviews.entSeqFor("犬", "vocabulary|犬|meaning")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(await reviews.entSeqFor("犬", "vocabulary|犬|reading")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("does not read again for an ambiguous word", async () => {
    const { fetchImpl } = answering(queue);
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.entSeqFor("はし", "vocabulary|はし|reading")).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("gives nothing, and tries again for the next question, when the queue cannot be read", async () => {
    const { fetchImpl } = answering(new Response("no", { status: 401 }), queue);
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.entSeqFor("食べる", "a")).toBeNull();
    expect(await reviews.entSeqFor("食べる", "b")).toBe(1358280);

    const down = createReviewQueue(async () => Promise.reject(new TypeError("offline")), "");
    expect(await down.entSeqFor("食べる", "a")).toBeNull();
  });
});
