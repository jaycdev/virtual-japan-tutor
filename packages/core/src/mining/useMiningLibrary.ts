import type {
  ApiClient,
  MinedSentence,
  MinedSentenceEdit,
  MinedSentencePage,
  MinedSentenceTarget,
  MinedSource,
} from "@vjt/api-client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";
import type { InterfaceLanguage } from "../i18n/language.ts";
import { minedSentencesQuery, type MinedSentenceFilter } from "./useMinedSentences.ts";

/** How many Mined Sentences one page of the Mining Library shows (the Story Library's size). */
export const MINING_LIBRARY_PAGE_SIZE = 20;

/**
 * When a sentence that was just saved or edited, and has no translation yet, is
 * read again to see whether the background job has made one: each is the wait
 * since the one before. The server asks the `story` AI Provider after the save
 * and does not wait for it, so the translation usually lands within a few
 * seconds; after the last of these the Learner can ask for it by hand.
 */
export const TRANSLATION_REFETCH_DELAYS_MS: readonly number[] = [2500, 5000];

export type MiningLibraryState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; page: MinedSentencePage };

export type MinedSourcesState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; sources: MinedSource[] };

/** Why an action failed: the server's `code`, a line fit to show, and (for a duplicate) the sentence already kept. */
export interface MiningFailure {
  ok: false;
  code?: string;
  message: string;
  /** Set with `duplicate_mined_sentence`: the Mined Sentence with the same text and Source. */
  existing?: MinedSentence;
}

export type MiningResult<T = object> = ({ ok: true } & T) | MiningFailure;

/** What the Learner types or picks to mine a sentence by hand. */
export interface SaveSentenceInput {
  text: string;
  /** Empty for none. */
  source: string;
  targets: MinedSentenceTarget[];
  /** The picture, already a WebP within the server's limits (the client's job to get it there). */
  snapshot?: Blob;
  /** Merge into the sentence the server reports as a duplicate, instead of being refused. */
  merge?: boolean;
  /** With `merge`: take the picture sent in place of the one the kept sentence has. */
  replaceSnapshot?: boolean;
}

export interface MiningLibrary {
  /** The page of Mined Sentences, newest first, for the current filter. */
  library: MiningLibraryState;
  /** The distinct Sources with their counts (`""` for none), for the Source filter. */
  sources: MinedSourcesState;
  /** Show the page that starts at `offset`. */
  loadPage(offset: number): void;
  /** Ask again after an error. */
  reload(): void;
  reloadSources(): void;
  /**
   * Change the text, the Source and/or the Target Words (only the fields given).
   * `sentence` is null when the Target Words were emptied: the sentence is then
   * deleted, as a Mined Sentence never exists without a Target Word.
   */
  edit(id: string, patch: MinedSentenceEdit): Promise<MiningResult<{ sentence: MinedSentence | null }>>;
  remove(id: string): Promise<MiningResult>;
  /** Ask the `story` AI Provider for the translation now (the server waits for it). */
  retranslate(id: string): Promise<MiningResult<{ sentence: MinedSentence }>>;
  /** Mine a sentence by hand. `merged` is true when it went into a duplicate the Learner agreed to. */
  save(input: SaveSentenceInput): Promise<MiningResult<{ sentence: MinedSentence; merged: boolean }>>;
}

type Held = { key: string; page: MinedSentencePage } | { key: string; failure: Failure };
type HeldSources = { sources: MinedSource[] } | { failure: Failure };

/**
 * The Mining Library (GLOSSARY: Mining Library, issue #151): every Mined
 * Sentence of the Learner, newest first, a page at a time, narrowed by a Word
 * (`entSeq`) and/or a Source (where `""` means "no Source"), with the actions
 * the Library offers. The client only displays and collects: the server owns the
 * order, the duplicate check, what is a Target Word and the translation.
 *
 * Changing the filter starts again at the first page. Edits, deletes and
 * translations patch the page in place and then read it again quietly, so a
 * sentence that no longer matches the filter, or the pager's counts, follow the
 * server. A sentence that is saved or edited without a translation is read again
 * after a short wait (`TRANSLATION_REFETCH_DELAYS_MS`), so the translation the
 * server makes in the background appears without a reload.
 *
 * Failures are held untranslated and rendered in the current Interface Language;
 * an action's failure is rendered when it happens. Like the other hooks it never
 * rejects.
 */
export function useMiningLibrary(
  client: ApiClient,
  filter: MinedSentenceFilter = {},
  options: { pageSize?: number; translationDelaysMs?: readonly number[] } = {},
): MiningLibrary {
  const { language } = useInterfaceLanguage();
  const { entSeq, source } = filter;
  const pageSize = options.pageSize ?? MINING_LIBRARY_PAGE_SIZE;
  const translationDelays = options.translationDelaysMs ?? TRANSLATION_REFETCH_DELAYS_MS;

  // `source` may be "" (no Source), so the key tells that apart from absent.
  const filterKey = `${entSeq ?? ""}|${source === undefined ? "-" : `s${source}`}`;
  const [paged, setPaged] = useState({ filterKey, offset: 0 });
  const offset = paged.filterKey === filterKey ? paged.offset : 0;
  const key = `${filterKey}@${offset}`;
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<Held | null>(null);
  const [sourcesAttempt, setSourcesAttempt] = useState(0);
  const [heldSources, setHeldSources] = useState<HeldSources | null>(null);

  // The latest of what the callbacks below read, so they stay stable. Written in a
  // layout effect, so a call right after a commit sees that commit and not the one before.
  const latest = useRef({ client, language, key, filterKey, pageSize, translationDelays });
  useLayoutEffect(() => {
    latest.current = { client, language, key, filterKey, pageSize, translationDelays };
  });

  useEffect(() => {
    let cancelled = false;
    client
      .GET("/mining/sentences", { params: { query: minedSentencesQuery({ entSeq, source }, pageSize, offset) } })
      .then(({ data, error, response }) => {
        if (cancelled) return;
        if (!data) {
          setHeld({ key, failure: apiFailure(error, response.status) });
        } else if (data.items.length === 0 && data.total > 0 && offset > 0) {
          // The last sentence of the last page went: step back to the new last page.
          setPaged({ filterKey, offset: Math.floor((data.total - 1) / pageSize) * pageSize });
        } else {
          setHeld({ key, page: data });
        }
      })
      .catch(() => {
        if (!cancelled) setHeld({ key, failure: UNREACHABLE_FAILURE });
      });
    return () => {
      cancelled = true;
    };
  }, [client, entSeq, source, offset, pageSize, key, filterKey, attempt]);

  useEffect(() => {
    let cancelled = false;
    client
      .GET("/mining/sources")
      .then(({ data, error, response }) => {
        if (cancelled) return;
        setHeldSources(data ? { sources: data } : { failure: apiFailure(error, response.status) });
      })
      .catch(() => {
        if (!cancelled) setHeldSources({ failure: UNREACHABLE_FAILURE });
      });
    return () => {
      cancelled = true;
    };
  }, [client, sourcesAttempt]);

  /** Change the page we hold, if it is still the one on screen. */
  const patchPage = useCallback((change: (page: MinedSentencePage) => MinedSentencePage) => {
    setHeld((prev) =>
      prev && "page" in prev && prev.key === latest.current.key ? { key: prev.key, page: change(prev.page) } : prev,
    );
  }, []);
  const replaceSentence = useCallback(
    (sentence: MinedSentence) =>
      patchPage((page) => ({ ...page, items: page.items.map((s) => (s.id === sentence.id ? sentence : s)) })),
    [patchPage],
  );
  const dropSentence = useCallback(
    (id: string) =>
      patchPage((page) => {
        const items = page.items.filter((s) => s.id !== id);
        return { ...page, items, total: Math.max(0, page.total - (page.items.length - items.length)) };
      }),
    [patchPage],
  );
  /** Read the page and the Sources again, without going back to a loading state. */
  const refresh = useCallback(() => {
    setAttempt((n) => n + 1);
    setSourcesAttempt((n) => n + 1);
  }, []);

  // Translation watch: read a sentence again until the background job has made
  // its translation, a couple of times at most.
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const disposed = useRef(false);
  const watchTranslation = useCallback(
    (id: string) => {
      const step = (index: number) => {
        const delay = latest.current.translationDelays[index];
        if (delay === undefined) return;
        const timer = setTimeout(() => {
          timers.current.delete(timer);
          latest.current.client
            .GET("/mining/sentences/{id}", { params: { path: { id } } })
            .then(({ data }) => {
              if (disposed.current) return;
              if (data && data.translation !== null) replaceSentence(data);
              else step(index + 1);
            })
            .catch(() => {
              if (!disposed.current) step(index + 1);
            });
        }, delay);
        timers.current.add(timer);
      };
      step(0);
    },
    [replaceSentence],
  );
  useEffect(() => {
    const pending = timers.current;
    disposed.current = false;
    return () => {
      disposed.current = true;
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const loadPage = useCallback((next: number) => {
    setPaged({ filterKey: latest.current.filterKey, offset: Math.max(0, next) });
  }, []);
  const reload = useCallback(() => {
    setHeld(null);
    setAttempt((n) => n + 1);
  }, []);
  const reloadSources = useCallback(() => {
    setHeldSources(null);
    setSourcesAttempt((n) => n + 1);
  }, []);

  const edit = useCallback(
    async (id: string, patch: MinedSentenceEdit): Promise<MiningResult<{ sentence: MinedSentence | null }>> => {
      const { client: api, language: lang } = latest.current;
      try {
        const { data, error, response } = await api.PATCH("/mining/sentences/{id}", {
          params: { path: { id } },
          body: patch,
        });
        if (response.status === 204) {
          dropSentence(id);
          refresh();
          return { ok: true, sentence: null };
        }
        if (data) {
          replaceSentence(data);
          refresh();
          if (data.translation === null) watchTranslation(data.id);
          return { ok: true, sentence: data };
        }
        return failureOf(lang, error, response.status);
      } catch {
        return unreachable(lang);
      }
    },
    [dropSentence, refresh, replaceSentence, watchTranslation],
  );

  const remove = useCallback(
    async (id: string): Promise<MiningResult> => {
      const { client: api, language: lang } = latest.current;
      try {
        const { error, response } = await api.DELETE("/mining/sentences/{id}", { params: { path: { id } } });
        if (response.status !== 204) return failureOf(lang, error, response.status);
        dropSentence(id);
        refresh();
        return { ok: true };
      } catch {
        return unreachable(lang);
      }
    },
    [dropSentence, refresh],
  );

  const retranslate = useCallback(
    async (id: string): Promise<MiningResult<{ sentence: MinedSentence }>> => {
      const { client: api, language: lang } = latest.current;
      try {
        const { data, error, response } = await api.POST("/mining/sentences/{id}/translation", {
          params: { path: { id } },
        });
        if (!data) return failureOf(lang, error, response.status);
        replaceSentence(data);
        return { ok: true, sentence: data };
      } catch {
        return unreachable(lang);
      }
    },
    [replaceSentence],
  );

  const save = useCallback(
    async (input: SaveSentenceInput): Promise<MiningResult<{ sentence: MinedSentence; merged: boolean }>> => {
      const { client: api, language: lang } = latest.current;
      // The save is multipart: the Target Words travel as a JSON string and the flags as "true" or "false".
      const targets = JSON.stringify(input.targets);
      const form = new FormData();
      form.set("text", input.text);
      form.set("source", input.source);
      form.set("targets", targets);
      form.set("merge", String(input.merge === true));
      form.set("replaceSnapshot", String(input.replaceSnapshot === true));
      if (input.snapshot) form.set("snapshot", input.snapshot, "snapshot.webp");
      try {
        const { data, error, response } = await api.POST("/mining/sentences", {
          // The typed body names the fields; the FormData above is what goes on the wire.
          body: { text: input.text, source: input.source, targets },
          bodySerializer: () => form,
        });
        if (!data) return failureOf(lang, error, response.status);
        // A new sentence lands first in a newest-first list.
        setPaged({ filterKey: latest.current.filterKey, offset: 0 });
        refresh();
        if (data.translation === null) watchTranslation(data.id);
        return { ok: true, sentence: data, merged: response.status === 200 };
      } catch {
        return unreachable(lang);
      }
    },
    [refresh, watchTranslation],
  );

  let state: MiningLibraryState = { status: "loading" };
  if (held && held.key === key) {
    state =
      "page" in held
        ? { status: "ready", page: held.page }
        : { status: "error", message: renderFailure(language, held.failure) };
  }
  let sources: MinedSourcesState = { status: "loading" };
  if (heldSources) {
    sources =
      "sources" in heldSources
        ? { status: "ready", sources: heldSources.sources }
        : { status: "error", message: renderFailure(language, heldSources.failure) };
  }
  return { library: state, sources, loadPage, reload, reloadSources, edit, remove, retranslate, save };
}

/** A failed call's own words; a duplicate carries the sentence it would have copied. */
function failureOf(
  language: InterfaceLanguage,
  error: { code?: string; message?: string; existing?: MinedSentence } | undefined,
  status: number,
): MiningFailure {
  return {
    ok: false,
    code: error?.code,
    message: renderFailure(language, apiFailure(error, status)),
    ...(error?.existing ? { existing: error.existing } : {}),
  };
}

function unreachable(language: InterfaceLanguage): MiningFailure {
  return { ok: false, message: renderFailure(language, UNREACHABLE_FAILURE) };
}
