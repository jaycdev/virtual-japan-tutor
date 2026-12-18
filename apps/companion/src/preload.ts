// What the Companion loads ahead of the Learner answering a review question.
//
// While a vocabulary question is on screen the panel is not shown, but the word's Mined
// Sentences and the first sentence's Snapshot can already be on their way, so that answering
// draws the panel at once. This is the cache for them: one per visit to the review page, by the
// word's JMdict entry (ent_seq).
//
//   - What it holds is the answer of the server, not anything drawn: the list of sentences and the
//     bytes of the first Snapshot. Blob URLs are never made here. The panel makes one from the
//     bytes when it shows the Snapshot and gives it back when the sentence changes or the panel
//     goes, so the cache and the panel never own the same URL, and a word asked a second time
//     (its meaning, then its reading) gets a new URL from the same bytes.
//   - A load still running when the Learner answers is the one the panel waits for: the list and
//     the Snapshot are separate promises, so a slow Snapshot does not hold back the text.
//   - An entry is good for ten minutes, then the word is loaded afresh. Deleting one of the
//     word's sentences drops the entry, and leaving the review page drops them all.
//   - A load that failed is dropped and not remembered: the panel then asks the normal way, once.
//   - Only the word of the current question is loaded (no look-ahead).

import type { MediaResult, SentencesResult, ServerApi } from "./serverApi.ts";

/** How long a word's loaded sentences are kept before the next question for it loads them again. */
export const PRELOAD_FRESH_MS = 10 * 60 * 1000;

/** The first sentence's Snapshot, with the sentence it belongs to. */
export interface PreloadedSnapshot {
  id: string;
  result: MediaResult;
}

/** What was (or is being) loaded for a word. Neither promise ever rejects. */
export interface Preload {
  /** The first page of the word's Mined Sentences. */
  list: Promise<SentencesResult>;
  /** The first sentence's Snapshot; null when it has none or the list did not load. */
  snapshot: Promise<PreloadedSnapshot | null>;
}

export interface PreloadCache {
  /** Starts loading a word unless it is loaded or loading, and fresh. */
  start(entSeq: number): void;
  /** What there is for the word: finished or still loading; null when nothing, or when it has gone stale. */
  get(entSeq: number): Preload | null;
  /** Drops a word (one of its sentences was deleted). */
  invalidate(entSeq: number): void;
  /** Drops everything (the Learner left the review page). */
  clear(): void;
}

export interface PreloadCacheOptions {
  api: ServerApi;
  /** For tests: the time in milliseconds. */
  now?: () => number;
}

interface Entry extends Preload {
  loadedAt: number;
}

export function createPreloadCache({ api, now = () => Date.now() }: PreloadCacheOptions): PreloadCache {
  const entries = new Map<number, Entry>();

  const fresh = (entry: Entry) => now() - entry.loadedAt < PRELOAD_FRESH_MS;

  return {
    start(entSeq) {
      // A long review does not keep the Snapshot bytes of every word it has asked about.
      for (const [other, entry] of entries) if (!fresh(entry)) entries.delete(other);
      const known = entries.get(entSeq);
      if (known) return;

      // The API reports its own troubles as answers; a throw is one it did not foresee.
      const list = api.listMinedSentences(entSeq).catch((): SentencesResult => ({ status: "failed" }));
      const snapshot = list.then(async (result): Promise<PreloadedSnapshot | null> => {
        const first = result.status === "ok" ? result.sentences[0] : undefined;
        if (!first?.hasSnapshot) return null;
        return { id: first.id, result: await api.snapshot(first.id).catch((): MediaResult => ({ status: "failed" })) };
      });
      const entry: Entry = { loadedAt: now(), list, snapshot };
      entries.set(entSeq, entry);
      // A list that did not load is not kept: the next ask loads it again.
      void list.then((result) => {
        if (result.status !== "ok" && entries.get(entSeq) === entry) entries.delete(entSeq);
      });
    },
    get(entSeq) {
      const entry = entries.get(entSeq);
      if (!entry) return null;
      if (!fresh(entry)) {
        entries.delete(entSeq);
        return null;
      }
      return entry;
    },
    invalidate(entSeq) {
      entries.delete(entSeq);
    },
    clear() {
      entries.clear();
    },
  };
}
