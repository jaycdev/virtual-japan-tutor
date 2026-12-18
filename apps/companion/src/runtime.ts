// What the Companion does on MaruMori's pages: find the word a page is about, and show that
// word's Mined Sentences in the panel. The pieces it joins are separate:
//
//   - the page adapters: marumori/wordPage.ts (a word page's JMdict id), marumori/reviewPage.ts
//     and marumori/reviewQueue.ts (a review question's JMdict id), marumori/placement.ts,
//   - the API wrapper: serverApi.ts, every call to the server,
//   - the preload cache: preload.ts, what a review question's word loads before it is answered,
//   - the settings: settings.ts (kept values), tokenStore.ts (the token), settingsDialog.ts (the
//     one dialog that changes them, opened from the manager's single menu entry),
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
import { isPlaced, place, reviewInfoPlacement, wordPagePlacement } from "./marumori/placement.ts";
import { isReviewPageUrl, readReviewQuestion, type ReviewQuestion } from "./marumori/reviewPage.ts";
import { createReviewQueue, type Resolution, type ReviewQueue } from "./marumori/reviewQueue.ts";
import { normalizeOrigin, serverOriginProblem } from "./origin.ts";
import { createPanel, type BlobUrls, type Panel, type PanelAudio, type PanelFailure } from "./panel.ts";
import { createPreloadCache } from "./preload.ts";
import { createServerApi, type ServerApi } from "./serverApi.ts";
import {
  readLanguage,
  readPreload,
  readShowBeforeAnswer,
  say,
  writeLanguage,
  writePreload,
  writeShowBeforeAnswer,
} from "./settings.ts";
import { closeSettingsDialog, openSettingsDialog } from "./settingsDialog.ts";
import { createTokenStore } from "./tokenStore.ts";
import { watchUrl, type WatchedWindow } from "./watcher.ts";

/** How long the page has to be quiet before the Companion looks at it again. */
export const OBSERVE_DEBOUNCE_MS = 100;
/** The longest a page that never goes quiet (an animation, a clock) can keep the Companion from looking. */
export const OBSERVE_MAX_WAIT_MS = 500;
/** How long before a review question whose queue could not be read is tried once more. */
export const REVIEW_RETRY_MS = 3000;

export interface CompanionEnvironment {
  gm: Gm;
  /** The page's window. */
  win: Window & WatchedWindow;
  /** MaruMori's own fetch (the page's, with the Learner's session), for its data routes. */
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** The server's origin, as written into the script. */
  serverOrigin: string;
  /** For tests: stand-ins for the API, the audio element and blob URLs, and shadow roots they can look into. */
  api?: ServerApi;
  createAudio?: (url: string) => PanelAudio;
  blobUrls?: BlobUrls;
  shadowMode?: "open" | "closed";
  isUserEvent?: (event: Event) => boolean;
  /** For tests: the time in milliseconds, which the preload cache's freshness is measured by. */
  now?: () => number;
}

type Mode = { kind: "none" } | { kind: "word"; page: WordPageUrl } | { kind: "review"; search: string };

/** Starts the Companion on this page. Returns a function that stops it. */
export function startCompanion(env: CompanionEnvironment): () => void {
  const { gm, win } = env;
  const doc = win.document;
  const tokens = createTokenStore(gm);

  // The Device Token only goes to the one origin written into the script, and only over a
  // connection a passer-by cannot read. A copy that cannot say so shows why instead.
  const problem = isServedByServer(env.serverOrigin) ? serverOriginProblem(env.serverOrigin) : "invalid";
  const serverOrigin = normalizeOrigin(env.serverOrigin) ?? env.serverOrigin;
  const unusable: PanelFailure | null = problem === "insecure" ? "insecure" : problem === "invalid" ? "not-served" : null;
  const api = unusable !== null ? null : (env.api ?? createServerApi({ gm, tokens, serverOrigin }));
  const maruMori = (input: string, init?: RequestInit) => env.fetch(input, init);

  let language: InterfaceLanguage = "en";
  let showBeforeAnswer = false;
  let preloadOn = true;
  const settingsLoaded = Promise.all([readLanguage(gm), readShowBeforeAnswer(gm), readPreload(gm)])
    .then(([lang, before, preload]) => {
      language = lang;
      showBeforeAnswer = before;
      preloadOn = preload;
    })
    .catch(() => undefined);

  // What a review question's word loads before the question is answered (preload.ts).
  const preloads = api ? createPreloadCache({ api, ...(env.now ? { now: env.now } : {}) }) : null;

  let panel: Panel | null = null;
  const getPanel = (): Panel => {
    panel ??= createPanel({
      doc,
      api,
      serverOrigin,
      language,
      onSetToken: () => void guarded(openSettings),
      onSentenceDeleted: (entSeq) => preloads?.invalidate(entSeq),
      ...(env.createAudio ? { createAudio: env.createAudio } : {}),
      ...(env.blobUrls ? { blobUrls: env.blobUrls } : {}),
      ...(env.shadowMode ? { shadowMode: env.shadowMode } : {}),
      ...(env.isUserEvent ? { isUserEvent: env.isUserEvent } : {}),
    });
    // A word page wants the full card. A review starts compact, then takes the layout of the
    // spot it is placed at (see placeOnReview). The default is for a panel not yet placed: one
    // on the page keeps the layout its spot gave it.
    if (!panel.host.isConnected) panel.setLayout(mode.kind === "review" ? "compact" : "full");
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

  // What shows when the Companion cannot work here at all: always the same one line.
  const showUnusable = (panelNow: Panel) => {
    if (unusable === null) return false;
    panelNow.showFailure(unusable);
    return true;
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
  const resolved = new Map<string, Promise<Resolution>>();
  const retried = new Set<string>();
  /** The questions whose word was already asked about before an answer: once each, so a failed try is not repeated until the answer. */
  const preloadAttempted = new Set<string>();
  /** The question that was preloaded last and is still on screen unanswered. */
  let preloadedIdentity: string | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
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

  /** Whether a review question's word is loaded before the question is answered: not while the panel shows before it. */
  const preloading = () => preloads !== null && preloadOn && !showBeforeAnswer;

  // — Word pages. —
  const showWordPage = async (page: WordPageUrl, mine: number) => {
    await settingsLoaded;
    if (mine !== visit) return;
    const panelNow = getPanel();
    if (unusable !== null || !api) {
      panelWanted = true;
      showUnusable(panelNow);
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
  const questionResolved = (text: string, identity: string): Promise<Resolution> => {
    let known = resolved.get(identity);
    if (!known) {
      queue ??= createReviewQueue(maruMori, mode.kind === "review" ? mode.search : "");
      known = queue.resolve(text, identity);
      resolved.set(identity, known);
      // A queue that could not be read is not remembered as "no word": see the retry below.
      void known.then((result) => {
        if (result.status === "unavailable" && resolved.get(identity) === known) resolved.delete(identity);
      });
    }
    return known;
  };

  /** Starts reading MaruMori's review queue now, so the first question finds it read. */
  const warmQueue = () => {
    if (mode.kind !== "review") return;
    queue ??= createReviewQueue(maruMori, mode.search);
    queue.warm();
  };

  /** A vocabulary question that is not answered yet: its word's Mined Sentences and first Snapshot start loading, silently. */
  const preloadQuestion = (question: ReviewQuestion, mine: number) => {
    const identity = question.identity;
    if (!preloads || preloadAttempted.has(identity)) return;
    preloadAttempted.add(identity);
    preloadedIdentity = identity;
    void questionResolved(question.text, identity).then((result) => {
      if (mine === visit && result.status === "found") preloads.start(result.entSeq);
    });
  };

  /** One more try, a few seconds later, for a question whose queue could not be read; then it is let be. */
  const retryLater = (identity: string, mine: number) => {
    if (retried.has(identity)) return;
    retried.add(identity);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (mine === visit && shownIdentity === identity) {
        shownIdentity = null;
        tick();
      }
    }, REVIEW_RETRY_MS);
  };

  /** Puts the panel at the question's spot, in the layout that spot wants. Nothing moves if it is already there. */
  const placeOnReview = (question: ReviewQuestion) => {
    const panelNow = getPanel();
    panelNow.setLayout(question.layout);
    if (question.placement) place(panelNow.host, question.placement);
  };

  const keepOnReviewPage = async (mine: number) => {
    await settingsLoaded;
    if (mine !== visit) return;
    const question = readReviewQuestion(doc);
    // A question is preloaded once while it is on screen unanswered. Once it is answered, or gone from the
    // screen, it may be preloaded again when it comes back (a retry, a word whose sentences went stale,
    // a preload that failed, a word whose sentence was deleted).
    if (question?.answered) preloadAttempted.delete(question.identity);
    if (preloadedIdentity !== null && preloadedIdentity !== question?.identity) {
      preloadAttempted.delete(preloadedIdentity);
      preloadedIdentity = null;
    }
    const visible = question !== null && question.type === "vocabulary" && (question.answered || showBeforeAnswer);
    if (!question || !visible) {
      if (question?.type === "vocabulary" && !question.answered && preloading()) preloadQuestion(question, mine);
      if (shownIdentity !== null || panel?.host.isConnected) removePanel();
      return;
    }

    if (question.identity !== shownIdentity) {
      removePanel();
      shownIdentity = question.identity;
      const identity = question.identity;
      if (unusable !== null || !api) {
        // The queue is not even read: nothing could be shown from it.
        const panelNow = getPanel();
        showUnusable(panelNow);
        if (question.placement) placeOnReview(question);
        else place(panelNow.host, { how: "append", ref: doc.body });
        return;
      }
      const result = await questionResolved(question.text, identity);
      if (mine !== visit || shownIdentity !== identity) return;
      if (result.status === "unavailable") {
        retryLater(identity, mine);
        return;
      }
      if (result.status === "none") return;
      shownEntSeq = result.entSeq;
      const again = readReviewQuestion(doc);
      if (again?.identity === identity && again.placement) placeOnReview(again);
      await getPanel().showWord(result.entSeq, false, preloads?.get(result.entSeq) ?? undefined);
      return;
    }
    if ((shownEntSeq !== null || unusable !== null) && question.placement) placeOnReview(question);
  };

  // — Watching the page. —
  let observer: MutationObserver | null = null;
  let observedKind: "word" | "review" | null = null;
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let maxWait: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (debounce !== null) clearTimeout(debounce);
    if (maxWait !== null) clearTimeout(maxWait);
    debounce = maxWait = null;
  };
  const tick = () => {
    clearTimers();
    const mine = visit;
    if (mode.kind === "word") void guarded(keepOnWordPage);
    else if (mode.kind === "review") void guarded(() => keepOnReviewPage(mine));
  };
  /** Looks at the page once it has been quiet for a moment, and at the latest after a while however busy it is. */
  const schedule = () => {
    if (debounce !== null) clearTimeout(debounce);
    debounce = setTimeout(tick, OBSERVE_DEBOUNCE_MS);
    maxWait ??= setTimeout(tick, OBSERVE_MAX_WAIT_MS);
  };

  /**
   * The Learner answering, when the page is already showing the info area: MaruMori disables the
   * answer input and draws the info area in the same frame, so the panel is placed at once, in
   * that frame, rather than popping in after the rest of it. Its Mined Sentences are already
   * loaded when they are preloaded, so nothing here waits on a timer. When the input is disabled
   * but the info area is not drawn yet, the panel waits for it like any other change: placed now,
   * it would sit under Redo / Next and then jump.
   */
  const answeredWithInfoArea = (records: MutationRecord[]) =>
    records.some((record) => record.type === "attributes" && record.attributeName === "disabled") &&
    reviewInfoPlacement(doc) !== null;

  const onPageChange = (records: MutationRecord[]) => {
    if (mode.kind === "review" && answeredWithInfoArea(records)) tick();
    else schedule();
  };

  const startWatchingPage = (kind: "word" | "review") => {
    if (observer && observedKind === kind) return;
    observer?.disconnect();
    observer = new MutationObserver(onPageChange);
    observedKind = kind;
    // The body, whose own node MaruMori's app never replaces. A word page changes by elements
    // coming and going. A review also changes in place: the question's text is replaced, and the
    // answer input becomes disabled once it is answered. Nothing else (no other attribute, no
    // text elsewhere) wakes the Companion.
    observer.observe(
      doc.body,
      kind === "word"
        ? { childList: true, subtree: true }
        : { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled"] },
    );
  };
  const stopWatchingPage = () => {
    observer?.disconnect();
    observer = null;
    observedKind = null;
    clearTimers();
  };

  const onAddress = (href: string) => {
    const mine = ++visit;
    removePanel();
    queue = null;
    resolved.clear();
    retried.clear();
    preloadAttempted.clear();
    preloads?.clear();
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;

    const word = parseWordPageUrl(href);
    if (word) {
      mode = { kind: "word", page: word };
      startWatchingPage("word");
      void guarded(() => showWordPage(word, mine));
    } else if (isReviewPageUrl(href)) {
      mode = { kind: "review", search: new URL(href).search };
      startWatchingPage("review");
      void guarded(async () => {
        await settingsLoaded;
        if (mine === visit && preloading()) warmQueue();
      });
      void guarded(() => keepOnReviewPage(mine));
    } else {
      mode = { kind: "none" };
      stopWatchingPage();
    }
  };

  // — The settings dialog, and the manager's one menu entry that opens it. —
  const setLanguage = async (choice: InterfaceLanguage) => {
    language = parseInterfaceLanguage(choice);
    panel?.setLanguage(language);
    await writeLanguage(gm, language);
  };
  const setShowBefore = async (show: boolean) => {
    showBeforeAnswer = show;
    if (mode.kind === "review") tick();
    await writeShowBeforeAnswer(gm, show);
  };
  const setPreload = async (on: boolean) => {
    preloadOn = on;
    if (on && mode.kind === "review") {
      // Turned on mid-question: the question on screen is loaded now.
      preloadAttempted.clear();
      if (preloading()) warmQueue();
      tick();
    }
    await writePreload(gm, on);
  };
  /** What a changed token means for what is on screen: what was loaded with the old one is let go, and the panel asks again. */
  const tokenChanged = async () => {
    preloads?.clear();
    preloadAttempted.clear();
    if (shownEntSeq !== null) await getPanel().showWord(shownEntSeq, true);
    else if (mode.kind === "review") tick();
  };
  const saveToken = async (token: string): Promise<boolean> => {
    try {
      await tokens.set(token);
    } catch {
      return false;
    }
    await tokenChanged();
    return true;
  };

  const openSettings = async () => {
    await settingsLoaded;
    let hasToken = false;
    try {
      hasToken = (await tokens.get()) !== null;
    } catch {
      // Without GM_getValue there is no token to show, and saving one says so.
    }
    await openSettingsDialog({
      doc,
      settings: { language, showBeforeAnswer, preload: preloadOn },
      hasToken,
      onSaveToken: saveToken,
      onClearToken: () => saveToken(""),
      onLanguage: (choice) => void guarded(() => setLanguage(choice)),
      onShowBeforeAnswer: (show) => void guarded(() => setShowBefore(show)),
      onPreload: (on) => void guarded(() => setPreload(on)),
      ...(env.shadowMode ? { shadowMode: env.shadowMode } : {}),
      ...(env.isUserEvent ? { isUserEvent: env.isUserEvent } : {}),
    });
  };
  // The one entry, made once: its label is in the language the Companion started in.
  void settingsLoaded.then(() => gm.registerMenuCommand(say(language, "companion.menuSettings"), () => void guarded(openSettings)));

  const stopWatchingUrl = watchUrl(win, onAddress);
  return () => {
    visit++;
    stopWatchingUrl();
    stopWatchingPage();
    if (retryTimer !== null) clearTimeout(retryTimer);
    preloads?.clear();
    closeSettingsDialog(doc);
    panel?.destroy();
    panel = null;
  };
}
