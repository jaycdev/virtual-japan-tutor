// What the Companion does on MaruMori's pages: find the word a page is about, and show that
// word's Mined Sentences in the panel. The pieces it joins are separate:
//
//   - the page adapters: marumori/wordPage.ts (a word page's JMdict id), marumori/reviewPage.ts
//     and marumori/reviewQueue.ts (a review question's JMdict id), marumori/placement.ts,
//   - the API wrapper: serverApi.ts, every call to the server,
//   - the settings: settings.ts, the token, the language and the review option,
//   - the panel: panel.ts, the one thing drawn.
//
// MaruMori is a single-page app, so this follows the address (watcher.ts) and, on the pages it
// works on, the DOM (a debounced MutationObserver): it puts the panel back if MaruMori redraws
// without it, and on a review shows it only for the question on screen. On any other page it
// does nothing at all: no observer, no panel. Nothing it does throws into the page.

import { parseInterfaceLanguage, type InterfaceLanguage } from "@vjt/core";
import { isServedByServer } from "./config.ts";
import type { Gm } from "./gm.ts";
import { fetchWordFacts, parseWordPageUrl, type WordFacts, type WordPageUrl } from "./marumori/wordPage.ts";
import { isPlaced, place, wordPagePlacement } from "./marumori/placement.ts";
import { isReviewPageUrl, readReviewQuestion } from "./marumori/reviewPage.ts";
import { createReviewQueue, type ReviewQueue } from "./marumori/reviewQueue.ts";
import { createPanel, type BlobUrls, type Panel, type PanelAudio } from "./panel.ts";
import { createServerApi, type ServerApi } from "./serverApi.ts";
import {
  languageLabel,
  promptForToken,
  readLanguage,
  readShowBeforeAnswer,
  say,
  writeLanguage,
  writeShowBeforeAnswer,
} from "./settings.ts";
import { themeOf, watchTheme } from "./theme.ts";
import { createTokenStore } from "./tokenStore.ts";
import { watchUrl, type WatchedWindow } from "./watcher.ts";

/** How long the page has to be quiet before the Companion looks at it again. */
export const OBSERVE_DEBOUNCE_MS = 100;

export interface CompanionEnvironment {
  gm: Gm;
  /** The page's window. */
  win: Window & WatchedWindow;
  /** MaruMori's own fetch (the page's, with the Learner's session), for its data routes. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** The server's origin, as written into the script. */
  serverOrigin: string;
  /** For tests: stand-ins for the API, the audio element and blob URLs. */
  api?: ServerApi;
  createAudio?: (url: string) => PanelAudio;
  blobUrls?: BlobUrls;
}

type Mode = { kind: "none" } | { kind: "word"; page: WordPageUrl } | { kind: "review"; search: string };

/** Starts the Companion on this page. Returns a function that stops it. */
export function startCompanion(env: CompanionEnvironment): () => void {
  const { gm, win } = env;
  const doc = win.document;
  const served = isServedByServer(env.serverOrigin);
  const tokens = createTokenStore(gm);
  const api = env.api ?? (served ? createServerApi({ gm, tokens, serverOrigin: env.serverOrigin }) : null);
  const maruMori = (input: string, init?: RequestInit) => env.fetch(input, init);

  let language: InterfaceLanguage = "en";
  let showBeforeAnswer = false;
  const settingsLoaded = Promise.all([readLanguage(gm), readShowBeforeAnswer(gm)])
    .then(([lang, before]) => {
      language = lang;
      showBeforeAnswer = before;
    })
    .catch(() => undefined);

  let panel: Panel | null = null;
  const getPanel = (): Panel => {
    panel ??= createPanel({
      doc,
      api,
      serverOrigin: env.serverOrigin,
      language,
      theme: themeOf(doc),
      onSetToken: () => void guarded(setToken),
      ...(env.createAudio ? { createAudio: env.createAudio } : {}),
      ...(env.blobUrls ? { blobUrls: env.blobUrls } : {}),
    });
    return panel;
  };

  /** Runs `work`, and keeps whatever it throws out of the page. */
  const guarded = async (work: () => unknown) => {
    try {
      await work();
    } catch {
      // The Companion is an add-on: a failure here must never reach MaruMori's page.
    }
  };

  // MaruMori's answer for a word page stays good for as long as the page is open.
  const facts = new Map<string, Promise<WordFacts | null>>();

  let mode: Mode = { kind: "none" };
  /** Bumped by every change of address: an answer for a page the Learner has left is dropped. */
  let visit = 0;
  /** The entry the panel is showing (or about to show) on this page. */
  let shownEntSeq: number | null = null;
  /** The panel belongs on this word page, so it is put back if MaruMori's redraw takes it away. */
  let panelWanted = false;

  // Review pages.
  let queue: ReviewQueue | null = null;
  const resolved = new Map<string, Promise<number | null>>();
  /** The review question the panel was set up for. */
  let shownIdentity: string | null = null;

  const removePanel = () => {
    if (panel) {
      panel.clear();
      panel.host.remove();
    }
    shownEntSeq = null;
    shownIdentity = null;
    panelWanted = false;
  };

  const setToken = async () => {
    const answer = promptForToken(win, language);
    if (answer === null) return;
    await tokens.set(answer);
    if (shownEntSeq !== null) await getPanel().showWord(shownEntSeq, true);
  };

  // — Word pages. —
  const showWordPage = async (page: WordPageUrl, mine: number) => {
    await settingsLoaded;
    if (mine !== visit) return;
    const panelNow = getPanel();
    if (!api) {
      panelWanted = true;
      panelNow.showFailure("not-served");
      place(panelNow.host, wordPagePlacement(doc));
      return;
    }

    const cacheKey = `${page.key}${page.search}`;
    let word = facts.get(cacheKey);
    if (!word) {
      word = fetchWordFacts(maruMori, page);
      facts.set(cacheKey, word);
      // A failed read is tried again on the next visit.
      word.catch(() => facts.delete(cacheKey));
    }
    let entry: WordFacts | null;
    try {
      entry = await word;
    } catch {
      if (mine !== visit) return;
      panelWanted = true;
      panelNow.showFailure("failed");
      place(panelNow.host, wordPagePlacement(doc));
      return;
    }
    if (mine !== visit) return;
    if (!entry) {
      removePanel();
      return;
    }
    shownEntSeq = entry.entSeq;
    panelWanted = true;
    place(panelNow.host, wordPagePlacement(doc));
    await panelNow.showWord(entry.entSeq);
  };

  const keepOnWordPage = () => {
    if (!panelWanted) return;
    const host = getPanel().host;
    const placement = wordPagePlacement(doc);
    if (!isPlaced(host, placement)) place(host, placement);
  };

  // — Review pages. —
  const questionResolved = (text: string, identity: string): Promise<number | null> => {
    let known = resolved.get(identity);
    if (!known) {
      queue ??= createReviewQueue(maruMori, mode.kind === "review" ? mode.search : "");
      known = queue.entSeqFor(text, identity);
      resolved.set(identity, known);
    }
    return known;
  };

  const keepOnReviewPage = async (mine: number) => {
    await settingsLoaded;
    if (mine !== visit) return;
    const question = readReviewQuestion(doc);
    const visible = question !== null && question.type === "vocabulary" && (question.answered || showBeforeAnswer);
    if (!question || !visible) {
      if (shownIdentity !== null || panel?.host.isConnected) removePanel();
      return;
    }

    if (question.identity !== shownIdentity) {
      removePanel();
      shownIdentity = question.identity;
      const identity = question.identity;
      const entSeq = await questionResolved(question.text, identity);
      if (mine !== visit || shownIdentity !== identity) return;
      if (entSeq === null) return;
      shownEntSeq = entSeq;
      const again = readReviewQuestion(doc);
      if (again?.identity === identity && again.placement) place(getPanel().host, again.placement);
      await getPanel().showWord(entSeq);
      return;
    }
    if (shownEntSeq !== null && question.placement) place(getPanel().host, question.placement);
  };

  // — Watching the page. —
  let observer: MutationObserver | null = null;
  let stopTheme: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = () => {
    timer = null;
    const mine = visit;
    if (mode.kind === "word") void guarded(keepOnWordPage);
    else if (mode.kind === "review") void guarded(() => keepOnReviewPage(mine));
  };
  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(tick, OBSERVE_DEBOUNCE_MS);
  };

  const startWatchingPage = () => {
    if (observer) return;
    observer = new MutationObserver(schedule);
    observer.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["disabled", "class"],
    });
    stopTheme = watchTheme(doc, (theme) => panel?.setTheme(theme));
  };
  const stopWatchingPage = () => {
    observer?.disconnect();
    observer = null;
    stopTheme?.();
    stopTheme = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const onAddress = (href: string) => {
    const mine = ++visit;
    removePanel();
    queue = null;
    resolved.clear();

    const word = parseWordPageUrl(href);
    if (word) {
      mode = { kind: "word", page: word };
      startWatchingPage();
      void guarded(() => showWordPage(word, mine));
    } else if (isReviewPageUrl(href)) {
      mode = { kind: "review", search: new URL(href).search };
      startWatchingPage();
      void guarded(() => keepOnReviewPage(mine));
    } else {
      mode = { kind: "none" };
      stopWatchingPage();
    }
  };

  // — The manager's menu. —
  void settingsLoaded.then(() => {
    gm.registerMenuCommand(say(language, "companion.menuSetToken"), () => void guarded(setToken));
    for (const choice of ["en", "ja", "ja-furigana"] as const) {
      gm.registerMenuCommand(say(language, "companion.menuLanguage", { language: languageLabel(choice) }), () =>
        void guarded(async () => {
          language = parseInterfaceLanguage(choice);
          await writeLanguage(gm, language);
          panel?.setLanguage(language);
        }),
      );
    }
    gm.registerMenuCommand(say(language, "companion.menuShowBefore"), () => void guarded(() => setShowBefore(true)));
    gm.registerMenuCommand(say(language, "companion.menuShowAfter"), () => void guarded(() => setShowBefore(false)));
  });

  const setShowBefore = async (show: boolean) => {
    showBeforeAnswer = show;
    await writeShowBeforeAnswer(gm, show);
    if (mode.kind === "review") tick();
  };

  const stopWatchingUrl = watchUrl(win, onAddress);
  return () => {
    visit++;
    stopWatchingUrl();
    stopWatchingPage();
    panel?.destroy();
    panel = null;
  };
}
