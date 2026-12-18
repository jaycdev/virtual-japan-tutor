import { describe, expect, it } from "vitest";
import { createPreloadCache, PRELOAD_FRESH_MS } from "./preload.ts";
import type { SentencesResult } from "./serverApi.ts";
import { bytes, fakeApi } from "./test/fakeApi.ts";
import { minedSentence } from "./test/sentences.ts";

const withSnapshot = minedSentence({ id: "a", hasSnapshot: true });
const without = minedSentence({ id: "b" });
const ok = (...items: ReturnType<typeof minedSentence>[]): SentencesResult => ({ status: "ok", sentences: items, total: items.length });

function setup(sentences: SentencesResult = ok(withSnapshot, without)) {
  const api = fakeApi({ sentences, snapshot: bytes(7, 8, 9) });
  let now = 5_000;
  const cache = createPreloadCache({ api, now: () => now });
  return { api, cache, advance: (ms: number) => (now += ms) };
}

describe("the preload cache", () => {
  it("loads a word's first page and its first sentence's Snapshot", async () => {
    const { api, cache } = setup();
    cache.start(42);
    const loaded = cache.get(42);
    await expect(loaded?.list).resolves.toMatchObject({ status: "ok" });
    await expect(loaded?.snapshot).resolves.toEqual({ id: "a", result: bytes(7, 8, 9) });
    expect(api.listMinedSentences).toHaveBeenCalledWith(42);
    expect(api.snapshot).toHaveBeenCalledWith("a");
    expect(api.snapshot).toHaveBeenCalledTimes(1);
  });

  it("holds bytes, never a blob URL", async () => {
    const { cache } = setup();
    cache.start(42);
    const snapshot = await cache.get(42)?.snapshot;
    expect(snapshot?.result.status === "ok" && snapshot.result.bytes instanceof ArrayBuffer).toBe(true);
  });

  it("fetches no Snapshot when the first sentence has none, or there are no sentences", async () => {
    const first = setup(ok(without, withSnapshot));
    first.cache.start(1);
    await expect(first.cache.get(1)?.snapshot).resolves.toBeNull();
    const none = setup(ok());
    none.cache.start(1);
    await expect(none.cache.get(1)?.snapshot).resolves.toBeNull();
    expect(first.api.snapshot).not.toHaveBeenCalled();
    expect(none.api.snapshot).not.toHaveBeenCalled();
  });

  it("gives the loading itself to whoever asks while it is running: never a second load", async () => {
    const { api, cache } = setup();
    cache.start(42);
    const early = cache.get(42);
    cache.start(42);
    cache.start(42);
    expect(cache.get(42)).toBe(early);
    await early?.snapshot;
    cache.start(42);
    expect(api.listMinedSentences).toHaveBeenCalledTimes(1);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
  });

  it("keeps a word for ten minutes, then loads it again", async () => {
    const { api, cache, advance } = setup();
    cache.start(42);
    await cache.get(42)?.snapshot;
    advance(PRELOAD_FRESH_MS - 1);
    expect(cache.get(42)).not.toBeNull();
    cache.start(42);
    expect(api.listMinedSentences).toHaveBeenCalledTimes(1);

    advance(1);
    expect(cache.get(42)).toBeNull();
    cache.start(42);
    expect(api.listMinedSentences).toHaveBeenCalledTimes(2);
    expect(cache.get(42)).not.toBeNull();
  });

  it("sweeps the words that went stale when another is started, so a long review keeps no old Snapshot bytes", async () => {
    const { cache, advance } = setup();
    cache.start(1);
    advance(PRELOAD_FRESH_MS);
    cache.start(2);
    // Had word 1 only been left to age, it would be good again if the clock were moved back; it is gone.
    advance(-PRELOAD_FRESH_MS + 1);
    expect(cache.get(1)).toBeNull();
    expect(cache.get(2)).not.toBeNull();
  });

  it("keeps words apart", async () => {
    const { api, cache } = setup();
    cache.start(1);
    cache.start(2);
    expect(api.listMinedSentences.mock.calls.map(([entSeq]) => entSeq)).toEqual([1, 2]);
    expect(cache.get(3)).toBeNull();
  });

  it("drops a word whose sentence was deleted, and only that word", async () => {
    const { api, cache } = setup();
    cache.start(1);
    cache.start(2);
    cache.invalidate(1);
    expect(cache.get(1)).toBeNull();
    expect(cache.get(2)).not.toBeNull();
    cache.start(1);
    expect(api.listMinedSentences).toHaveBeenCalledTimes(3);
  });

  it("drops everything when cleared", () => {
    const { cache } = setup();
    cache.start(1);
    cache.start(2);
    cache.clear();
    expect(cache.get(1)).toBeNull();
    expect(cache.get(2)).toBeNull();
  });

  it("does not remember a list that failed, so the word can be loaded again, and says so in the answer", async () => {
    const { api, cache } = setup({ status: "unreachable" });
    cache.start(1);
    const loaded = cache.get(1);
    await expect(loaded?.list).resolves.toEqual({ status: "unreachable" });
    await expect(loaded?.snapshot).resolves.toBeNull();
    expect(cache.get(1)).toBeNull();
    cache.start(1);
    expect(api.listMinedSentences).toHaveBeenCalledTimes(2);
  });

  it("turns a throw into a failed answer rather than a rejection", async () => {
    const { api, cache } = setup();
    api.listMinedSentences.mockRejectedValueOnce(new Error("boom"));
    cache.start(1);
    await expect(cache.get(1)?.list).resolves.toEqual({ status: "failed" });
  });

  it("keeps the text when the Snapshot fails, with the failure in the Snapshot's own answer", async () => {
    const { api, cache } = setup();
    api.snapshot.mockResolvedValueOnce({ status: "unreachable" });
    cache.start(1);
    const loaded = cache.get(1);
    await expect(loaded?.list).resolves.toMatchObject({ status: "ok" });
    await expect(loaded?.snapshot).resolves.toEqual({ id: "a", result: { status: "unreachable" } });
    expect(cache.get(1)).toBe(loaded);
  });

  it("is not broken by a Snapshot call that throws", async () => {
    const { api, cache } = setup();
    api.snapshot.mockRejectedValueOnce(new Error("boom"));
    cache.start(1);
    await expect(cache.get(1)?.snapshot).resolves.toEqual({ id: "a", result: { status: "failed" } });
  });
});
