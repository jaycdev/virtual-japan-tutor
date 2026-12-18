import type { ApiClient, MinedSentence } from "@vjt/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";

/** How many Mined Sentences a Dictionary Entry shows before "show more". */
export const MINED_SENTENCES_PREVIEW = 3;
/** How many more each "show more" reveals. */
export const MINED_SENTENCES_STEP = 5;
/** How many the server is asked for at a time. */
const PAGE_SIZE = 50;

export type MinedSentencesState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      /** The ones to show now, newest first. Empty when the word has none: show nothing. */
      sentences: MinedSentence[];
      /** How many the word has in all, shown or not. */
      total: number;
      /** How many are still hidden behind "show more". */
      remaining: number;
      /** The next page is being asked for (a word with more than a page of them). */
      loadingMore: boolean;
      /** Asking for the next page failed; `showMore` tries again. */
      moreError: string | null;
    };

export interface MinedSentencesRead {
  state: MinedSentencesState;
  /** Reveal the next few; asks the server for the next page when the loaded ones run out. */
  showMore(): void;
  /** Ask again after an error. */
  reload(): void;
}

interface Held {
  key: string;
  items: MinedSentence[];
  total: number;
  shown: number;
  loadingMore: boolean;
  moreFailure: Failure | null;
  failure: Failure | null;
}

/**
 * One word's Mined Sentences, newest first, for its Dictionary Entry
 * (GLOSSARY: Mined Sentence, issue #151): GET /mining/sentences filtered by
 * `entSeq`. The client only displays what the API returns; the server decides
 * the order and what is a Target Word.
 *
 * It shows the first few (`MINED_SENTENCES_PREVIEW`) and `showMore` reveals
 * `MINED_SENTENCES_STEP` more. The first request fetches a whole page, so
 * `showMore` only touches the server for a word with more Mined Sentences than
 * that. The listing never carries media: a Snapshot and a Voice Clip are read
 * on demand by `useMinedSnapshot` and `useMinedVoiceClips`.
 *
 * A word with none reads `ready` with no sentences, and the Dictionary Entry
 * shows nothing for it. Late answers (another word, a reload) are dropped, and
 * failures are held untranslated and rendered in the current Interface Language.
 * Like the other hooks it never rejects.
 */
export function useMinedSentences(client: ApiClient, entSeq: number): MinedSentencesRead {
  const { language } = useInterfaceLanguage();
  const [attempt, setAttempt] = useState(0);
  const key = `${entSeq}:${attempt}`;
  const [held, setHeld] = useState<Held | null>(null);

  // The latest of what the callbacks below read, so they stay stable.
  const latest = useRef({ held, key, client, entSeq });
  useEffect(() => {
    latest.current = { held, key, client, entSeq };
  });

  useEffect(() => {
    let cancelled = false;
    const settled = (over: Pick<Held, "items" | "total" | "failure">) => {
      if (!cancelled) setHeld({ key, shown: MINED_SENTENCES_PREVIEW, loadingMore: false, moreFailure: null, ...over });
    };
    client
      .GET("/mining/sentences", { params: { query: { entSeq, limit: PAGE_SIZE } } })
      .then(({ data, error, response }) => {
        if (data) settled({ items: data.items, total: data.total, failure: null });
        else settled({ items: [], total: 0, failure: apiFailure(error, response.status) });
      })
      .catch(() => settled({ items: [], total: 0, failure: UNREACHABLE_FAILURE }));
    return () => {
      cancelled = true;
    };
  }, [client, entSeq, key]);

  const fetchMore = useCallback((forKey: string, offset: number) => {
    const { client: api, entSeq: ent } = latest.current;
    const update = (change: (prev: Held) => Held) =>
      setHeld((prev) => (prev && prev.key === forKey ? change(prev) : prev));
    update((prev) => ({ ...prev, loadingMore: true, moreFailure: null }));
    api
      .GET("/mining/sentences", { params: { query: { entSeq: ent, limit: PAGE_SIZE, offset } } })
      .then(({ data, error, response }) => {
        if (!data) {
          update((prev) => ({ ...prev, loadingMore: false, moreFailure: apiFailure(error, response.status) }));
          return;
        }
        update((prev) => {
          // A Mined Sentence saved meanwhile shifts the pages by one: keep each once.
          const have = new Set(prev.items.map((s) => s.id));
          const items = [...prev.items, ...data.items.filter((s) => !have.has(s.id))];
          return { ...prev, items, total: data.total, loadingMore: false };
        });
      })
      .catch(() => update((prev) => ({ ...prev, loadingMore: false, moreFailure: UNREACHABLE_FAILURE })));
  }, []);

  const showMore = useCallback(() => {
    const { held: current, key: currentKey } = latest.current;
    if (!current || current.key !== currentKey || current.failure || current.loadingMore) return;
    // After a failed page the same press asks for that page again.
    const shown = current.moreFailure ? current.shown : current.shown + MINED_SENTENCES_STEP;
    setHeld({ ...current, shown, moreFailure: null });
    if (shown > current.items.length && current.items.length < current.total) {
      fetchMore(currentKey, current.items.length);
    }
  }, [fetchMore]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  let state: MinedSentencesState = { status: "loading" };
  if (held && held.key === key) {
    if (held.failure) {
      state = { status: "error", message: renderFailure(language, held.failure) };
    } else {
      const sentences = held.items.slice(0, held.shown);
      state = {
        status: "ready",
        sentences,
        total: held.total,
        remaining: Math.max(0, held.total - sentences.length),
        loadingMore: held.loadingMore,
        moreError: held.moreFailure ? renderFailure(language, held.moreFailure) : null,
      };
    }
  }
  return { state, showMore, reload };
}
