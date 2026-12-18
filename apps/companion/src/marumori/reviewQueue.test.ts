import { describe, expect, it, vi } from "vitest";
import recorded from "../test/fixtures/reviews.queue.json";
import { createReviewQueue, decodeReviewQueue, matchQuestionText, queueUrl } from "./reviewQueue.ts";

// The recorded queue is a trimmed copy of what MaruMori's API answered for the Learner: only
// the fields the Companion may read (ADR 0002). A real answer carries much more, which decoding
// must drop. Words MaruMori never queued twice, or under one spelling, are made up in the tests.

const word = (id: string, form: string, kana: string, extra: Record<string, unknown> = {}) => ({
  _id: `Vocabulary/${id}`,
  _key: id,
  id: `1${id}`,
  allForms: [{ text: form, main: true }],
  allKana: [kana],
  allKanji: [form],
  currentForm: { _id: `VocabularyForms/${id}`, form },
  ...extra,
});

describe("decoding the recorded review queue", () => {
  it("keeps the vocabulary items' ids and spellings and nothing else", () => {
    const words = decodeReviewQueue(recorded);
    expect(words).toEqual([
      { entSeq: 1467810, key: "56516", currentForm: "熱気", spellings: ["熱気", "ねっき"] },
      { entSeq: 1310130, key: "28234", currentForm: "支給", spellings: ["支給", "しきゅう"] },
      { entSeq: 1312780, key: "28752", currentForm: "資本", spellings: ["資本", "しほん"] },
    ]);
  });

  it("leaves the kanji item out, which has no id and no forms", () => {
    expect(recorded.reviews.some((review) => review._id.startsWith("Kanji/"))).toBe(true);
    expect(decodeReviewQueue(recorded)).toHaveLength(3);
  });
});

describe("decoding other payloads", () => {
  it("drops every field it does not read, even when MaruMori sends content", () => {
    const rich = {
      reviews: [
        word("5", "あ", "あ", {
          allForms: [{ text: "あ", main: true, meanings: ["a definition"] }],
          currentForm: { _id: "VocabularyForms/5", form: "あ", reading: "x" },
          meaning_story: "a story",
          definitions: ["a definition"],
          progress: { level: 3 },
        }),
      ],
    };
    const [decoded] = decodeReviewQueue(rich);
    expect(JSON.stringify(decoded)).not.toMatch(/story|definition|progress|level|reading/);
    expect(Object.keys(decoded ?? {}).sort()).toEqual(["currentForm", "entSeq", "key", "spellings"]);
  });

  it("skips items without a JMdict number, and never throws on another shape", () => {
    expect(decodeReviewQueue({ reviews: [{ _id: "Vocabulary/1", id: "abc" }, { _id: "Vocabulary/2" }, { _id: "Vocabulary/3", id: 77 }, null, 4] })).toEqual([]);
    for (const payload of [null, undefined, "x", 4, [], {}, { reviews: "no" }]) expect(decodeReviewQueue(payload)).toEqual([]);
  });

  it("takes a vocabulary item with no forms at all", () => {
    expect(decodeReviewQueue({ reviews: [{ _id: "Vocabulary/9", id: "9" }] })).toEqual([{ entSeq: 9, key: null, currentForm: null, spellings: [] }]);
  });
});

describe("matching a question's text", () => {
  const words = decodeReviewQueue(recorded);

  it("finds the one entry whose spelling is shown", () => {
    expect(matchQuestionText(words, "熱気")).toEqual({ status: "found", entSeq: 1467810 });
    expect(matchQuestionText(words, " 資本 ")).toEqual({ status: "found", entSeq: 1312780 });
  });

  it("finds an entry by a spelling it has but is not showing", () => {
    expect(matchQuestionText(words, "しきゅう")).toEqual({ status: "found", entSeq: 1310130 });
  });

  it("counts an entry queued twice (meaning and reading) as one", () => {
    const twice = decodeReviewQueue({ reviews: [word("1", "猫", "ねこ"), word("1", "猫", "ねこ")] });
    expect(matchQuestionText(twice, "猫")).toEqual({ status: "found", entSeq: 11 });
  });

  it("prefers the item shown in that spelling over one that only has it", () => {
    const shown = decodeReviewQueue({
      reviews: [
        word("1", "はし", "はし"),
        word("2", "橋", "はし"),
      ],
    });
    expect(matchQuestionText(shown, "はし")).toEqual({ status: "found", entSeq: 11 });
  });

  it("says ambiguous when two entries share the text, and none when no entry has it", () => {
    const homographs = decodeReviewQueue({ reviews: [word("1", "橋", "はし"), word("2", "箸", "はし")] });
    expect(matchQuestionText(homographs, "はし")).toEqual({ status: "ambiguous" });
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
    const { fetchImpl, calls } = answering(recorded);
    const reviews = createReviewQueue(fetchImpl, "?studyListKey=k");
    expect(await reviews.resolve("熱気", "vocabulary|熱気|meaning")).toEqual({ status: "found", entSeq: 1467810 });
    expect(await reviews.resolve("支給", "vocabulary|支給|meaning")).toEqual({ status: "found", entSeq: 1310130 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.marumori.io/session/reviews?studyListKey=k");
    expect(calls[0]?.init?.credentials).toBe("include");
  });

  it("reads it again for a word it does not have, but only once for that question", async () => {
    const grown = { reviews: [...recorded.reviews, word("7", "猫", "ねこ")] };
    const { fetchImpl } = answering(recorded, grown);
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.resolve("猫", "vocabulary|猫|meaning")).toEqual({ status: "found", entSeq: 17 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    expect(await reviews.resolve("犬", "vocabulary|犬|meaning")).toEqual({ status: "none" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(await reviews.resolve("犬", "vocabulary|犬|meaning")).toEqual({ status: "none" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(await reviews.resolve("犬", "vocabulary|犬|reading")).toEqual({ status: "none" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("can be warmed: read once ahead of the first question, which then finds it read", async () => {
    const { fetchImpl } = answering(recorded);
    const reviews = createReviewQueue(fetchImpl, "");
    reviews.warm();
    reviews.warm();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await reviews.resolve("熱気", "a")).toEqual({ status: "found", entSeq: 1467810 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("lets a warm-up that failed be, silently, and reads again for the first question", async () => {
    const { fetchImpl } = answering(new Response("no", { status: 503 }), recorded);
    const reviews = createReviewQueue(fetchImpl, "");
    reviews.warm();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await reviews.resolve("熱気", "a")).toEqual({ status: "found", entSeq: 1467810 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not read again for an ambiguous word", async () => {
    const { fetchImpl } = answering({ reviews: [word("1", "橋", "はし"), word("2", "箸", "はし")] });
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.resolve("はし", "vocabulary|はし|reading")).toEqual({ status: "none" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("says the queue is unavailable when it cannot be read, and reads it again next time", async () => {
    const { fetchImpl } = answering(new Response("no", { status: 401 }), recorded);
    const reviews = createReviewQueue(fetchImpl, "");
    expect(await reviews.resolve("熱気", "a")).toEqual({ status: "unavailable" });
    expect(await reviews.resolve("熱気", "a")).toEqual({ status: "found", entSeq: 1467810 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    const down = createReviewQueue(async () => Promise.reject(new TypeError("offline")), "");
    expect(await down.resolve("熱気", "a")).toEqual({ status: "unavailable" });
    const notAQueue = createReviewQueue(async () => Response.json({ success: false }), "");
    expect(await notAQueue.resolve("熱気", "a")).toEqual({ status: "unavailable" });
  });
});
