// Finding the word a MaruMori vocabulary page is about.
//
// A word page is /dictionary/vocabulary/<key>?form=<spelling>. SvelteKit loads the page's
// data from the same address with /__data.json added, and that payload carries the JMdict
// id (`id`, the entry's ent_seq) next to MaruMori's own key, so the match with a Mined
// Sentence's Target Word is exact (ADR 0018). Only ids and spellings are read from it,
// never a definition or any other content (ADR 0002): see devalue.ts for how the reading
// stays out of the rest of the payload.

import { children, elements, unflatten, type Packed } from "./devalue.ts";

/** A word page's address, in the parts the data route needs. */
export interface WordPageUrl {
  /** MaruMori's own key for the entry (not the JMdict id). */
  key: string;
  /** The query string as it was, "?form=食べる" or "". It selects the written form. */
  search: string;
}

const WORD_PAGE = /^\/dictionary\/vocabulary\/([^/]+)\/?$/;

/** The word page `href` is, or null for any other address. Anything after `?` rides along. */
export function parseWordPageUrl(href: string): WordPageUrl | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname !== "marumori.io") return null;
  const match = WORD_PAGE.exec(url.pathname);
  if (!match?.[1]) return null;
  return { key: match[1], search: url.search };
}

/** The page's own data route, as a same-origin path. */
export function wordDataPath(page: WordPageUrl): string {
  return `/dictionary/vocabulary/${page.key}/__data.json${page.search}`;
}

/** What a word page says about its word, ids and spellings only. */
export interface WordFacts {
  /** The JMdict entry (ent_seq): what Mined Sentences' Target Words are saved against. */
  entSeq: number;
  /** MaruMori's key for the entry, when the page gives one. */
  key: string | null;
  /** The written form the page is showing, when it says so. */
  currentForm: string | null;
  /** Every spelling the entry has: its kanji forms, then its kana forms. */
  spellings: string[];
}

/**
 * Reads a word page's `__data.json` payload. Null when it is not the payload of a word
 * page, or its id is not a JMdict entry number. Never throws on a payload of another shape.
 */
export function extractWordFacts(payload: unknown): WordFacts | null {
  if (payload === null || typeof payload !== "object") return null;
  const nodes = (payload as { nodes?: unknown }).nodes;
  if (!Array.isArray(nodes)) return null;

  for (const node of nodes) {
    if (node === null || typeof node !== "object") continue;
    const data = (node as { data?: unknown }).data;
    if (!Array.isArray(data)) continue;
    const facts = wordFactsOfNode(data);
    if (facts) return facts;
  }
  return null;
}

function wordFactsOfNode(data: Packed): WordFacts | null {
  const vocabulary = children(data, 0)?.vocabulary;
  if (vocabulary === undefined) return null;
  const entry = children(data, vocabulary);
  if (!entry) return null;

  const text = (index: number | undefined): string | null => {
    if (index === undefined) return null;
    const value = unflatten(data, index);
    return typeof value === "string" && value !== "" ? value : null;
  };
  const texts = (index: number | undefined): string[] =>
    (index === undefined ? [] : (elements(data, index) ?? [])).flatMap((at) => text(at) ?? []);

  const id = text(entry.id);
  if (id === null || !/^\d+$/.test(id)) return null;
  const entSeq = Number(id);
  if (!Number.isSafeInteger(entSeq) || entSeq <= 0) return null;

  const currentForm = text(children(data, entry.currentForm ?? -1)?.form);
  const formsOf = (index: number | undefined): string[] =>
    (index === undefined ? [] : (elements(data, index) ?? [])).flatMap((at) => text(children(data, at)?.form) ?? []);

  const spellings = [...new Set([...texts(entry.allKanji), ...texts(entry.allKana), ...formsOf(entry.forms)])];
  return { entSeq, key: text(entry._key), currentForm, spellings };
}

/** A failed read of a word page's data (not a word page's data: that is `null`). */
export class WordPageError extends Error {
  constructor(readonly status: number) {
    super(`word page data answered ${status}`);
  }
}

/**
 * Fetches a word page's data from MaruMori itself (same origin, so the Learner's own
 * session applies) and reads its facts. Null when the payload is not a word's.
 */
export async function fetchWordFacts(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  page: WordPageUrl,
): Promise<WordFacts | null> {
  const response = await fetchImpl(wordDataPath(page), { credentials: "same-origin", headers: { Accept: "application/json" } });
  if (!response.ok) throw new WordPageError(response.status);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  return extractWordFacts(payload);
}
