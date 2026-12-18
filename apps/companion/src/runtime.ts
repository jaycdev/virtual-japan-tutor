// What the Companion does on MaruMori's pages, for now: on a word's page, find the word's JMdict
// entry, ask the server how many Mined Sentences it has, and say so in a small badge. Part 2
// replaces the badge with the panel; the pieces it builds on are already separate:
//
//   - the page adapter: marumori/wordPage.ts finds the word (and later, the review page's word),
//   - the API wrapper: serverApi.ts, every call to the server,
//   - the settings prompt: settings.ts, the token and the language,
//   - the badge: badge.ts, the one thing drawn.
//
// This file only joins them, and keeps a slow answer for a word the Learner has already left
// from being drawn over the page they are on now.

import { createBadge, type Badge } from "./badge.ts";
import { isServedByServer } from "./config.ts";
import type { Gm } from "./gm.ts";
import { fetchWordFacts, parseWordPageUrl, type WordFacts } from "./marumori/wordPage.ts";
import { createServerApi, type CountResult, type ServerApi } from "./serverApi.ts";
import { promptForToken, readLanguage, say } from "./settings.ts";
import { createTokenStore } from "./tokenStore.ts";
import { watchUrl, type WatchedWindow } from "./watcher.ts";

export interface CompanionEnvironment {
  gm: Gm;
  /** The page's window. */
  win: Window & WatchedWindow;
  /** MaruMori's own fetch (same origin as the page), for its data routes. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** The server's origin, as written into the script. */
  serverOrigin: string;
  /** For tests: a stand-in for the badge or the API. */
  badge?: Badge;
  api?: ServerApi;
}

/** Starts the Companion on this page. Returns a function that stops it. */
export function startCompanion(env: CompanionEnvironment): () => void {
  const { gm, win } = env;
  const served = isServedByServer(env.serverOrigin);
  const tokens = createTokenStore(gm);
  const api = env.api ?? (served ? createServerApi({ gm, tokens, serverOrigin: env.serverOrigin }) : null);
  const badge = env.badge ?? createBadge(win.document);

  // MaruMori's answer for a page stays good for as long as the page is open.
  const facts = new Map<string, Promise<WordFacts | null>>();
  let latest = 0;

  const setToken = async () => {
    const language = await readLanguage(gm);
    const answer = promptForToken(win, language);
    if (answer === null) return;
    await tokens.set(answer);
    void show(win.location.href);
  };

  const describe = (result: CountResult, language: Awaited<ReturnType<typeof readLanguage>>) => {
    switch (result.status) {
      case "ok":
        return { text: say(language, "companion.minedCount", { count: result.total }) };
      case "no-token":
        return { text: say(language, "companion.needsToken"), onClick: () => void setToken() };
      case "refused":
        return { text: say(language, "companion.tokenRefused"), onClick: () => void setToken() };
      case "unreachable":
        return { text: say(language, "companion.unreachable") };
      case "failed":
        return { text: say(language, "companion.failed") };
    }
  };

  const show = async (href: string) => {
    const mine = ++latest;
    const page = parseWordPageUrl(href);
    if (!page) {
      badge.hide();
      return;
    }
    const language = await readLanguage(gm);
    if (mine !== latest) return;
    if (!api) {
      badge.show({ text: say(language, "companion.notFromServer") });
      return;
    }

    const cacheKey = `${page.key}${page.search}`;
    let word = facts.get(cacheKey);
    if (!word) {
      word = fetchWordFacts((input, init) => env.fetch(input, init), page);
      facts.set(cacheKey, word);
      // A failed read is tried again on the next visit.
      word.catch(() => facts.delete(cacheKey));
    }
    let entry: WordFacts | null;
    try {
      entry = await word;
    } catch {
      if (mine === latest) badge.show({ text: say(language, "companion.failed") });
      return;
    }
    if (mine !== latest) return;
    if (!entry) {
      badge.hide();
      return;
    }

    const result = await api.countMinedSentences(entry.entSeq);
    if (mine !== latest) return;
    badge.show(describe(result, language));
  };

  void readLanguage(gm).then((language) => gm.registerMenuCommand(say(language, "companion.menuSetToken"), () => void setToken()));

  const stopWatching = watchUrl(win, (href) => void show(href));
  return () => {
    latest++;
    stopWatching();
    badge.hide();
  };
}
