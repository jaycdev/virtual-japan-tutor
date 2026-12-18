// The panel: a word's Mined Sentences on MaruMori's own page, newest first, one at a time.
//
// It lives in a closed shadow root, so MaruMori's styles cannot reach it and its own cannot
// leak out, and MaruMori's scripts cannot reach into it (MaruMori's class names are hashed and
// change with every deploy, so nothing here selects by them). It is drawn by hand, with no
// framework, to keep the userscript small: `render()` rebuilds the shadow root's content from
// the panel's state, and the media (blob URLs for the Snapshot and the Voice Clip) live outside
// it, so a redraw never loads them again.
//
// Media come through the server API with the Device Token (serverApi.ts), only for the
// sentence on show, and are given back (blob URLs revoked, audio stopped) when the sentence
// or the word changes or the panel goes away. The server lists a word's sentences a page at a
// time (200); the panel loads the next page when the Learner pages past the loaded ones.
// Deleting needs a click the Learner made: a click a page script makes for them is ignored.
//
// A word's sentences and first Snapshot can be handed in already loaded, or still loading
// (preload.ts, for a review question that was on screen before it was answered). Those are
// only bytes: the panel makes every blob URL itself, from them, and is the only one to revoke it.

import { highlightTargets, type InterfaceLanguage, type StringKey } from "@vjt/core";
import type { MinedSentence } from "@vjt/api-client";
import { appendRuby } from "./rubyDom.ts";
import { say, sayRuby } from "./settings.ts";
import type { MediaResult, SentencesResult, ServerApi, Trouble } from "./serverApi.ts";
import type { Preload, PreloadedSnapshot } from "./preload.ts";
import { icon, type IconName } from "./icons.ts";
import { BASE_STYLE } from "./styles.ts";

/** The element the panel lives in, found by this id. */
export const PANEL_ID = "vjt-companion-panel";

/**
 * "full": the Snapshot beside the sentence (a word page). "compact": narrower, to sit under a
 * review answer. "column": fills a column of a review's info area, with a bigger Snapshot.
 */
export type PanelLayout = "full" | "compact" | "column";

/** What the panel plays a Voice Clip through. */
export interface PanelAudio {
  play(): Promise<void>;
  pause(): void;
  onEnded(listener: () => void): void;
}

export interface BlobUrls {
  create(blob: Blob): string;
  revoke(url: string): void;
}

/** Why the panel has nothing to show that the Companion knew before asking the server. */
export type PanelFailure = "not-served" | "insecure" | "failed" | "no-grant";

export interface PanelOptions {
  doc: Document;
  /** Null when this copy cannot talk to a server: the panel then only says so. */
  api: ServerApi | null;
  /** The server's origin, as the Companion calls it (the Mining Library link goes there). */
  serverOrigin: string;
  language: InterfaceLanguage;
  /** The Learner wants to set the Device Token. */
  onSetToken(): void;
  /** One of the word's sentences was deleted, so anything kept of the word's list is out of date. */
  onSentenceDeleted?(entSeq: number): void;
  /** For tests: stand-ins for the audio element and for blob URLs, and a shadow root they can look into. */
  createAudio?: (url: string) => PanelAudio;
  blobUrls?: BlobUrls;
  shadowMode?: "open" | "closed";
  /** For tests, whose events are never trusted: which events count as made by the Learner (default: isTrusted). */
  isUserEvent?: (event: Event) => boolean;
}

export interface Panel {
  readonly host: HTMLElement;
  /**
   * Loads and shows the sentences of a JMdict entry. The same entry again is left as it is unless
   * `force`. With `preload` (the word's list and first Snapshot, loaded or loading) it asks the
   * server for neither unless that did not work: then it asks once, the normal way.
   */
  showWord(entSeq: number, force?: boolean, preload?: Preload): Promise<void>;
  /** Says why there is nothing to show. */
  showFailure(failure: PanelFailure): void;
  /** Forgets the word and gives back its media; the host stays where it is. */
  clear(): void;
  setLanguage(language: InterfaceLanguage): void;
  /** How much room the panel takes: "full" on a word page, "column" in a review's info area, "compact" under its answer. */
  setLayout(layout: PanelLayout): void;
  /** Gives everything back and takes the host off the page. */
  destroy(): void;
}

// The colours, sizes and base look are in styles.ts: MaruMori's own theme variables.
// The card flows around the Snapshot, the same in every layout: the Snapshot ("thumb") floats left
// and the play button floats left after it, so the sentence and the translation (plain text, in
// "text") run beside them and then, once past the picture, on at the card's full width. Under both,
// one row ("meta") clears the floats and spans the card: the Source, the buttons and any note or the
// delete question. A layout only sets how wide the Snapshot is (--vjt-thumb), the gap after it
// (--vjt-gap) and how wide the content may get (--vjt-flow-max). A Snapshot is a whole window (16:9),
// so it is never cropped to a strip: only a narrow screen stops the floating, and then the Snapshot
// is the card's full width on top, still 16:9.
const COMPACT = ':host([data-layout="compact"])';
const COLUMN = ':host([data-layout="column"])';
const STACKED = `
  .card { --vjt-sentence-size: var(--vjt-lg); --vjt-flow-max: none; padding: 16px; }
  ${COLUMN} .card { padding: 10px 0 0; }
  .thumb, .thumb-skeleton { float: none; width: 100%; margin: 0 0 16px; }
  .meta { margin-top: 16px; }
  .text[data-voice] { display: grid; grid-template-columns: 40px minmax(0, 1fr); column-gap: 16px; align-items: start; }
  .text[data-voice] > :not(.play) { grid-column: 2; }
  .text[data-voice] > .play { grid-column: 1; grid-row: 1 / span 2; float: none; margin: calc((var(--vjt-sentence-size) * 1.7 - 40px) / 2) 0 0; }
  .source.pill { max-width: 100%; white-space: normal; }
`;

const STYLE = `
  /* Each layout's own: the Snapshot's width, the gap after it, and how far the text and the meta row may run
     (a word page keeps its lines readable: the Snapshot, the gap and 46rem of text; with no Snapshot, 46rem).
     The percentage is of the card's content box, for the Snapshot and for these caps alike. */
  :host {
    display: block; margin: 32px 0; --vjt-thumb: clamp(240px, 30%, 360px); --vjt-gap: 20px;
    --vjt-flow-max: calc(var(--vjt-thumb) + var(--vjt-gap) + 46rem); --vjt-flow-max-bare: 46rem; --vjt-sentence-size: var(--vjt-xl);
  }
  /* As wide as MaruMori's answer box on a review page (700px, measured live). */
  ${COMPACT} {
    width: 100%; max-width: 700px; margin: 16px auto; --vjt-thumb: clamp(180px, 35%, 240px); --vjt-gap: 16px;
    --vjt-flow-max: none; --vjt-flow-max-bare: none; --vjt-sentence-size: var(--vjt-lg);
  }
  /* In the right column of a review's info area: the column's width, and a story section's spacing below. */
  ${COLUMN} { margin: 0 0 24px; --vjt-thumb: clamp(240px, 45%, 340px); --vjt-flow-max: none; --vjt-flow-max-bare: none; }
  .panel { color: var(--vjt-text); font-size: var(--vjt-base); line-height: 1.5; }
  /* On a wide word page the section itself ends where its readable content does (the largest
     Snapshot, the gap, 46rem of text and the card's padding), so the card has no empty half. */
  :host(:not([data-layout="compact"]):not([data-layout="column"])) .panel { max-width: calc(360px + 20px + 46rem + 40px); }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
  .title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; min-width: 0; }
  h3 { margin: 0; color: var(--vjt-title); font-size: var(--vjt-2xl); font-weight: 700; line-height: 2rem; }
  .origin { color: var(--vjt-text); font-size: var(--vjt-base); font-weight: 400; }
  .pager { display: flex; align-items: center; gap: 8px; color: var(--vjt-text); font-size: var(--vjt-sm); }
  /* flow-root: the card holds its floats, so its background always reaches below the Snapshot. */
  .card { display: flow-root; padding: 20px; border-radius: 16px; background: var(--vjt-card); }
  .card.no-thumb { --vjt-flow-max: var(--vjt-flow-max-bare); }
  .card.note { display: block; }
  .thumb {
    position: relative; display: block; float: left; width: var(--vjt-thumb); margin: 0 var(--vjt-gap) 12px 0; aspect-ratio: 16 / 9; padding: 0;
    overflow: hidden; border-radius: 12px; transition: var(--vjt-transition);
  }
  .thumb:hover { transform: translateY(-2px); box-shadow: 0 6px 16px color-mix(in srgb, CanvasText 22%, transparent); }
  .thumb img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
  /* Plain text, not a flex box: it runs beside the floats (the Snapshot, the play button) and under them. */
  .text { min-width: 0; max-width: var(--vjt-flow-max); }
  .sentence { margin: 0; color: var(--vjt-title); font-size: var(--vjt-sentence-size); font-weight: 500; line-height: 1.7; overflow-wrap: anywhere; }
  /* Narrower than MaruMori's English keyword chip: Japanese has no spaces, so wide side padding reads as gaps in the sentence. */
  mark { padding: 2px 2px; border-radius: 5px; -webkit-box-decoration-break: clone; box-decoration-break: clone; color: var(--vjt-accent); background: var(--vjt-accent-soft); font-weight: 700; }
  /* 40px, centred on the sentence's first line. Its margin box is shorter than a line, so only the first
     line makes room for it: the second line runs on at the Snapshot's edge. */
  .play {
    display: inline-flex; align-items: center; justify-content: center; float: left; width: 40px; height: 40px; padding: 10px;
    margin: calc((var(--vjt-sentence-size) * 1.7 - 40px) / 2) 16px -20px 0;
    border-radius: 50%; color: var(--vjt-white); background: var(--vjt-accent); transition: var(--vjt-transition);
  }
  .play:hover:not(:disabled) { filter: brightness(1.1); }
  .text > .quiet { margin-top: 8px; }
  /* The row under the Snapshot and the text, across the card (it clears both floats): the Source at the left, the buttons
     at the right (they wrap onto a second line only when they do not fit), notes and the delete question on a line of their own.
     A long Source is cut short with an ellipsis (its full text is its title) rather than push the buttons down. */
  .meta { display: flex; flex-wrap: wrap; clear: both; align-items: center; gap: 8px 16px; min-width: 0; max-width: var(--vjt-flow-max); margin-top: 12px; }
  .meta > .error, .meta > .thumb-note, .meta > .confirm { flex: 1 1 100%; }
  .source.pill {
    display: block; flex: 0 1 auto; min-width: 0; max-width: max(10rem, calc(100% - 17rem)); margin: 0; overflow: hidden;
    overflow-wrap: anywhere; text-overflow: ellipsis; white-space: nowrap;
  }
  /* A paragraph that works as a button (not a <button>, which would not run around the floats and would
     keep its lines in a box of its own); the text is blurred until it is clicked, with the hint after it. */
  .translation { display: block; margin: 8px 0 0; border-radius: 6px; color: var(--vjt-title); font-weight: 500; cursor: pointer; }
  .translation:focus-visible { outline: 2px solid var(--vjt-accent); outline-offset: 2px; }
  .translation > span { overflow-wrap: anywhere; }
  .translation.blurred > span { filter: blur(5px); user-select: none; }
  .translation .hint { display: inline-block; width: 18px; height: 18px; margin-inline-start: 8px; vertical-align: -3px; color: var(--vjt-text); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-inline-start: auto; }
  .confirm { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-radius: 12px; background: var(--vjt-red-soft); }
  .confirm p { margin: 0; color: var(--vjt-title); font-weight: 500; }
  .confirm p.quiet { color: var(--vjt-text); font-weight: 400; }
  .confirm .buttons { display: flex; gap: 8px; }
  .skeleton { border-radius: 8px; background: var(--vjt-skeleton); opacity: 0.5; animation: vjt-pulse 1.4s ease-in-out infinite; }
  .thumb-skeleton { float: left; width: var(--vjt-thumb); margin: 0 var(--vjt-gap) 12px 0; aspect-ratio: 16 / 9; border-radius: 12px; }
  .bar { height: 16px; }
  .bar + .bar { margin-top: 12px; }
  .bar.wide { width: 80%; }
  .bar.narrow { width: 55%; }
  .bar.pill-sized { width: 96px; height: 24px; border-radius: 16px; }
  @keyframes vjt-pulse { 50% { opacity: 0.25; } }
  .lightbox { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--vjt-backdrop); }
  .lightbox img { max-width: 100%; max-height: 100%; border-radius: 16px; }
  .lightbox .round { position: absolute; top: 16px; right: 16px; width: 40px; height: 40px; padding: 10px; color: var(--vjt-title); background: var(--vjt-card); }
  ${COMPACT} h3 { font-size: var(--vjt-lg); line-height: 1.5rem; }
  ${COMPACT} .origin { font-size: var(--vjt-sm); }
  ${COMPACT} .head { margin-bottom: 8px; }
  ${COMPACT} .pager .round { width: 28px; height: 28px; padding: 5px; }
  ${COMPACT} .card { padding: 16px; }
  /* Full-size heading and card; the Snapshot is 45% of the card, between 240px and 340px (16:9 shows whole). */
  /* MaruMori's review headings beside it ("Meaning Story") are 20px, 500, 28px high, 10px above their content. */
  ${COLUMN} h3 { font-size: 20px; font-weight: 500; line-height: 28px; }
  ${COLUMN} .origin { font-size: 0.88em; }
  /* The rest of that column is unboxed: content sits on the page, small dark EDIT-style
     buttons (10px corners, 5px padding) beside the title, body text in the muted colour. */
  ${COLUMN} { margin: 0 0 20px; }
  ${COLUMN} .head { justify-content: flex-start; gap: 20px; margin-bottom: 10px; }
  ${COLUMN} .card { padding: 10px 0 0; border-radius: 0; background: none; }
  ${COLUMN} .pager .round, ${COLUMN} .actions .pill {
    width: auto; height: auto; padding: 5px 8px; border-radius: 10px; color: var(--vjt-text); background: var(--vjt-button);
    font-size: var(--vjt-base); font-weight: 400;
  }
  ${COLUMN} .pager .round { padding: 5px; }
  ${COLUMN} .pager .round svg { width: 18px; height: 18px; }
  ${COLUMN} .pager .round:hover:not(:disabled), ${COLUMN} .actions .pill:hover:not(:disabled) { color: var(--vjt-title); background: var(--vjt-button); }
  ${COLUMN} .actions .pill.red { color: var(--vjt-red); }
  ${COLUMN} .source.pill { padding: 0; border-radius: 0; color: var(--vjt-text); background: none; font-size: var(--vjt-base); font-weight: 400; }
  ${COLUMN} .translation { color: var(--vjt-text); font-weight: 400; }
  @media (max-width: 560px) { ${STACKED} }
`;

type Failure = Trouble["status"] | PanelFailure;

type Snapshot = { id: string; status: "loading" } | { id: string; status: "ready"; url: string } | { id: string; status: "error" };
type Voice =
  | { id: string; status: "idle" }
  | { id: string; status: "loading" | "playing" }
  | { id: string; status: "error" };

const defaultBlobUrls: BlobUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => URL.revokeObjectURL(url),
};

const defaultAudio = (url: string): PanelAudio => {
  const audio = new Audio(url);
  return {
    play: () => audio.play(),
    pause: () => audio.pause(),
    onEnded: (listener) => audio.addEventListener("ended", listener),
  };
};

const TROUBLE_LINES: Record<Failure, StringKey> = {
  "no-token": "companion.needsToken",
  refused: "companion.tokenRefused",
  unreachable: "companion.unreachable",
  failed: "companion.failed",
  "no-grant": "companion.noGrant",
  "not-served": "companion.notFromServer",
  insecure: "companion.insecureOrigin",
};

type Params = Record<string, string | number>;

export function createPanel(options: PanelOptions): Panel {
  const { doc, api, serverOrigin, onSetToken } = options;
  const blobUrls = options.blobUrls ?? defaultBlobUrls;
  const createAudio = options.createAudio ?? defaultAudio;
  let language = options.language;

  const host = doc.createElement("div");
  host.id = PANEL_ID;
  host.dataset.layout = "full";
  const root = host.attachShadow({ mode: options.shadowMode ?? "closed" });
  const style = doc.createElement("style");
  style.textContent = BASE_STYLE + STYLE;
  const body = doc.createElement("div");
  body.className = "panel";
  root.append(style, body);
  // Keys pressed in the panel stay in it: MaruMori listens on the page for its own shortcuts
  // (Enter moves a review on), so Enter on the translation or a button would also skip ahead.
  // The panel's own handlers run first, on the element itself.
  for (const type of ["keydown", "keyup", "keypress"]) body.addEventListener(type, (event) => event.stopPropagation());

  // — State. —
  let view: { kind: "empty" } | { kind: "loading" } | { kind: "failure"; failure: Failure } | { kind: "sentences" } = { kind: "empty" };
  let entSeq: number | null = null;
  let sentences: MinedSentence[] = [];
  /** How many the server has for the word in all, loaded or not. */
  let total = 0;
  let loadingMore = false;
  let moreFailed = false;
  let index = 0;
  let revealed = false;
  let enlarged = false;
  let deleting: "no" | "asking" | "busy" = "no";
  let deleteFailure: Failure | null = null;
  let snapshot: Snapshot | null = null;
  let voice: Voice | null = null;
  let voiceUrl: string | null = null;
  let audio: PanelAudio | null = null;
  // Bumped whenever the sentence on show or the word changes: an answer for an earlier one is dropped.
  let sentenceRun = 0;
  // Bumped by each press of the play button and by anything that ends the clip.
  let voiceRun = 0;
  let wordRun = 0;
  let stopKeys: (() => void) | null = null;

  // — Words. —
  const t = (key: StringKey, params?: Params) => say(language, key, params);
  /** An element whose text is a table entry (with furigana when the language has it). */
  const textEl = <K extends keyof HTMLElementTagNameMap>(tag: K, key: StringKey, params?: Params, className?: string) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    appendRuby(doc, el, sayRuby(language, key, params));
    return el;
  };
  /**
   * Runs `onClick` for a click the Learner made, and ignores one a script of the page made
   * (element.click() is not trusted). Used for the buttons that delete: a script of the page
   * must not be able to delete a Learner's Mined Sentence by clicking for them.
   */
  const isUserEvent = options.isUserEvent ?? ((event: Event) => event.isTrusted);
  const trusted = (onClick: () => void) => (event: Event) => {
    if (isUserEvent(event)) onClick();
  };
  const button = (key: StringKey, onClick: () => void, className = "", focusKey: string = key, onlyTrusted = false) => {
    const el = textEl("button", key, undefined, className);
    el.type = "button";
    el.dataset.focus = focusKey;
    el.addEventListener("click", onlyTrusted ? trusted(onClick) : () => onClick());
    return el;
  };
  /** A button whose face is an icon and whose name is a table entry. */
  const iconButton = (name: IconName, label: StringKey, onClick: () => void, className = "", disabled = false) => {
    const el = doc.createElement("button");
    el.type = "button";
    el.className = className;
    el.append(icon(doc, name));
    el.dataset.focus = label;
    el.setAttribute("aria-label", t(label));
    el.disabled = disabled;
    el.addEventListener("click", () => onClick());
    return el;
  };

  // — Media. —
  const stopAudio = () => {
    audio?.pause();
    audio = null;
  };
  /** Gives back the Snapshot and the Voice Clip of the sentence that was on show. */
  const releaseMedia = () => {
    sentenceRun++;
    voiceRun++;
    stopAudio();
    if (snapshot?.status === "ready") blobUrls.revoke(snapshot.url);
    if (voiceUrl) blobUrls.revoke(voiceUrl);
    snapshot = null;
    voice = null;
    voiceUrl = null;
    revealed = false;
    enlarged = false;
    deleting = "no";
    deleteFailure = null;
    stopKeys?.();
    stopKeys = null;
  };

  const current = (): MinedSentence | null => (view.kind === "sentences" ? (sentences[index] ?? null) : null);

  /** A sentence comes on show: its Snapshot is fetched (the Voice Clip waits to be played). */
  const enterSentence = (preloaded?: Promise<PreloadedSnapshot | null>) => {
    releaseMedia();
    const sentence = current();
    if (!sentence?.hasSnapshot || !api) {
      render();
      return;
    }
    const run = sentenceRun;
    snapshot = { id: sentence.id, status: "loading" };
    render();
    const fetchSnapshot = (): Promise<MediaResult> =>
      (async () => api.snapshot(sentence.id))().catch((): MediaResult => ({ status: "failed" }));
    // A Snapshot that was preloaded is used as it is; one that was not, or that failed, is fetched the normal way.
    const loaded: Promise<MediaResult> = preloaded
      ? preloaded.then((early) => (early?.id === sentence.id && early.result.status === "ok" ? early.result : fetchSnapshot()))
      : fetchSnapshot();
    void loaded.then((result) => {
      if (run !== sentenceRun) return;
      if (result.status === "ok") {
        snapshot = { id: sentence.id, status: "ready", url: blobUrls.create(new Blob([result.bytes], { type: "image/webp" })) };
      } else {
        snapshot = { id: sentence.id, status: "error" };
      }
      render();
    });
  };

  const toggleVoice = async () => {
    const sentence = current();
    if (!sentence || !api) return;
    if (voice && (voice.status === "loading" || voice.status === "playing")) {
      voiceRun++;
      stopAudio();
      voice = { id: sentence.id, status: "idle" };
      render();
      return;
    }
    const run = ++voiceRun;
    const fail = () => {
      if (run !== voiceRun) return;
      stopAudio();
      voice = { id: sentence.id, status: "error" };
      render();
    };
    voice = { id: sentence.id, status: "loading" };
    render();
    if (!voiceUrl) {
      const result = await api.voiceClip(sentence.id);
      if (run !== voiceRun) return;
      if (result.status !== "ok") return fail();
      voiceUrl = blobUrls.create(new Blob([result.bytes], { type: "audio/ogg" }));
    }
    try {
      stopAudio();
      const player = createAudio(voiceUrl);
      audio = player;
      player.onEnded(() => {
        if (run !== voiceRun || audio !== player) return;
        voice = { id: sentence.id, status: "idle" };
        render();
      });
      await player.play();
      if (run !== voiceRun) return;
      voice = { id: sentence.id, status: "playing" };
      render();
    } catch {
      fail();
    }
  };

  // — Paging. —
  const hasMoreToLoad = () => sentences.length < total;

  function goTo(next: number) {
    if (deleting === "busy" || next < 0 || next === index) return;
    if (next < sentences.length) {
      index = next;
      enterSentence();
    } else if (hasMoreToLoad()) {
      void loadMore();
    }
  }

  /** The Learner has paged past the sentences that are loaded: the next page of the server's list comes in. */
  async function loadMore() {
    if (!api || entSeq === null || loadingMore) return;
    const run = wordRun;
    loadingMore = true;
    moreFailed = false;
    render();
    const result = await api.listMinedSentences(entSeq, sentences.length).catch((): SentencesResult => ({ status: "failed" }));
    if (run !== wordRun) return;
    loadingMore = false;
    if (result.status === "ok" && result.sentences.length > 0) {
      const known = new Set(sentences.map((s) => s.id));
      sentences = [...sentences, ...result.sentences.filter((s) => !known.has(s.id))];
      total = Math.max(result.total, sentences.length);
      index = Math.min(index + 1, sentences.length - 1);
      enterSentence();
      return;
    }
    // An empty page means the server has no more than it showed: stop offering them.
    if (result.status === "ok") total = sentences.length;
    else moreFailed = true;
    render();
  }

  // — Deleting. —
  const confirmDelete = async () => {
    const sentence = current();
    if (!sentence || !api || deleting === "busy") return;
    deleting = "busy";
    deleteFailure = null;
    render();
    const result = await api.deleteMinedSentence(sentence.id);
    if (result.status === "ok") {
      if (entSeq !== null) options.onSentenceDeleted?.(entSeq);
      const at = sentences.findIndex((s) => s.id === sentence.id);
      if (at === -1) return;
      sentences = sentences.filter((s) => s.id !== sentence.id);
      total = Math.max(total - 1, sentences.length);
      // The sentence that follows the deleted one (the next older) takes its place; at the end, the one before.
      if (at < index) index--;
      index = Math.min(index, Math.max(sentences.length - 1, 0));
      enterSentence();
      return;
    }
    if (current()?.id !== sentence.id) return;
    deleting = "no";
    deleteFailure = result.status;
    render();
  };

  // — Drawing. —
  const div = (className: string) => {
    const el = doc.createElement("div");
    el.className = className;
    return el;
  };
  /** The card MaruMori draws its sections in. */
  const card = (extra = "") => div(extra ? `card ${extra}` : "card");

  const failureLine = (failure: Failure, className = "quiet") => {
    const line = textEl("p", TROUBLE_LINES[failure], { origin: serverOrigin }, className);
    if (failure === "no-token" || failure === "refused") {
      line.append(doc.createTextNode(" "));
      line.append(button("companion.menuSetToken", onSetToken, "pill blue"));
    }
    return line;
  };

  /** A line of muted text (or a trouble) inside the card. */
  const drawNote = (line: HTMLElement): HTMLElement => {
    const note = card("note");
    note.append(line);
    return note;
  };

  /** A gentle placeholder in the card's shape while the sentences are on their way. */
  const drawSkeleton = (): HTMLElement => {
    const el = card("loading");
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", t("companion.loading"));
    const text = div("text");
    text.append(div("skeleton bar wide"), div("skeleton bar narrow"), div("skeleton bar pill-sized"));
    el.append(div("skeleton thumb-skeleton"), text);
    return el;
  };

  const drawPlayButton = (sentence: MinedSentence): HTMLElement => {
    const mine = voice?.id === sentence.id ? voice.status : "idle";
    const active = mine === "loading" || mine === "playing";
    const el = iconButton(
      mine === "playing" ? "stop" : mine === "loading" ? "spinner" : "play",
      active ? "mining.voiceClipStop" : "mining.voiceClipPlay",
      () => void toggleVoice(),
      "play",
    );
    el.dataset.state = active ? mine : "idle";
    return el;
  };

  const drawCard = (sentence: MinedSentence): HTMLElement => {
    const el = card();
    // The card's three parts: the Snapshot (floats beside the text), the text, and the meta row under both.
    const meta = div("meta");
    let hasThumb = false;

    if (sentence.hasSnapshot && snapshot?.id === sentence.id) {
      if (snapshot.status === "ready") {
        const url = snapshot.url;
        const thumb = doc.createElement("button");
        thumb.type = "button";
        thumb.className = "thumb";
        thumb.dataset.focus = "thumb";
        thumb.setAttribute("aria-label", t("mining.snapshotEnlargeAria"));
        const img = doc.createElement("img");
        img.src = url;
        img.alt = t("mining.snapshotAlt");
        thumb.append(img);
        thumb.addEventListener("click", () => {
          enlarged = true;
          startKeys();
          render();
        });
        el.append(thumb);
        hasThumb = true;
      } else if (snapshot.status === "loading") {
        const placeholder = div("skeleton thumb-skeleton");
        placeholder.setAttribute("aria-hidden", "true");
        el.append(placeholder);
        hasThumb = true;
      } else {
        meta.append(textEl("p", "mining.snapshotFailed", undefined, "quiet thumb-note"));
      }
    }
    // With no Snapshot the text takes the whole width.
    if (!hasThumb) el.classList.add("no-thumb");

    // The text is plain flow: the play button floats (after the Snapshot), the sentence and the translation run around them.
    const textArea = div("text");
    if (sentence.hasVoiceClip) {
      textArea.dataset.voice = "";
      textArea.append(drawPlayButton(sentence));
    }
    const text = doc.createElement("p");
    text.className = "sentence";
    text.lang = "ja";
    for (const part of highlightTargets(sentence.text, sentence.targets)) {
      if (part.target) {
        const mark = doc.createElement("mark");
        mark.textContent = part.text;
        text.append(mark);
      } else {
        text.append(doc.createTextNode(part.text));
      }
    }
    textArea.append(text);

    if (sentence.translation === null) {
      textArea.append(textEl("p", "mining.noTranslation", undefined, "quiet"));
    } else {
      // A paragraph with role "button", so it flows around the floats like the rest of the text; Enter and Space
      // work as they do on a button (revealing needs no trusted event: it deletes nothing).
      const reveal = doc.createElement("p");
      reveal.className = revealed ? "translation" : "translation blurred";
      reveal.dataset.focus = "translation";
      reveal.setAttribute("role", "button");
      reveal.tabIndex = 0;
      reveal.setAttribute("aria-label", t("mining.translationAria"));
      reveal.setAttribute("aria-pressed", String(revealed));
      const translation = doc.createElement("span");
      translation.lang = "en";
      translation.textContent = sentence.translation;
      reveal.append(translation);
      if (!revealed) {
        const hint = icon(doc, "hidden");
        hint.classList.add("hint");
        reveal.append(hint);
      }
      const toggle = () => {
        revealed = !revealed;
        render();
      };
      reveal.addEventListener("click", toggle);
      reveal.addEventListener("keydown", (event) => {
        if ((event.key !== "Enter" && event.key !== " ") || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
        event.preventDefault();
        toggle();
      });
      textArea.append(reveal);
    }
    el.append(textArea);

    if (sentence.source !== "") {
      const source = doc.createElement("p");
      source.className = "source pill purple";
      source.title = sentence.source;
      appendRuby(doc, source, sayRuby(language, "mining.source", { source: sentence.source }));
      meta.append(source);
    }
    if (voice?.id === sentence.id && voice.status === "error") meta.append(textEl("p", "mining.voiceClipFailed", undefined, "error"));

    if (deleteFailure) {
      meta.append(deleteFailure === "failed" ? textEl("p", "companion.deleteFailed", undefined, "error") : failureLine(deleteFailure, "error"));
    }

    if (deleting === "no") {
      const actions = div("actions");
      const edit = textEl("a", "companion.editInLibrary", undefined, "pill blue");
      edit.href = `${serverOrigin}/mining?word=${entSeq ?? ""}`;
      edit.target = "_blank";
      edit.rel = "noopener noreferrer";
      actions.append(
        edit,
        button(
          "mining.delete",
          () => {
            deleting = "asking";
            deleteFailure = null;
            render();
          },
          "pill red",
          "mining.delete",
          true,
        ),
      );
      meta.append(actions);
    } else {
      const confirm = div("confirm");
      confirm.setAttribute("role", "group");
      confirm.setAttribute("aria-label", t("mining.deleteTitle"));
      const buttons = div("buttons");
      const yes = button("mining.delete", () => void confirmDelete(), "pill solid", "confirm-delete", true);
      const no = button(
        "mining.deleteKeep",
        () => {
          deleting = "no";
          render();
        },
        "pill plain",
      );
      yes.disabled = no.disabled = deleting === "busy";
      buttons.append(yes, no);
      confirm.append(textEl("p", "mining.deleteTitle"), textEl("p", "mining.deleteBody", { text: sentence.text }, "quiet"), buttons);
      meta.append(confirm);
    }
    el.append(meta);
    return el;
  };

  const drawLightbox = (): HTMLElement | null => {
    if (!enlarged || snapshot?.status !== "ready") return null;
    const overlay = div("lightbox");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", t("mining.snapshotAlt"));
    const img = doc.createElement("img");
    img.src = snapshot.url;
    img.alt = t("mining.snapshotAlt");
    overlay.append(img, iconButton("close", "mining.snapshotCloseAria", closeLightbox, "round"));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeLightbox();
    });
    return overlay;
  };

  function closeLightbox() {
    enlarged = false;
    stopKeys?.();
    stopKeys = null;
    render();
    body.querySelector<HTMLElement>('[data-focus="thumb"]')?.focus();
  }

  function startKeys() {
    stopKeys?.();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeLightbox();
    };
    doc.addEventListener("keydown", onKey);
    stopKeys = () => doc.removeEventListener("keydown", onKey);
  }

  /** The section's heading, like MaruMori's own ("Meaning Story (MaruMori)"), with the pager at its right. */
  const drawHeader = (): HTMLElement => {
    const header = div("head");
    const title = div("title");
    const origin = doc.createElement("span");
    origin.className = "origin";
    origin.textContent = `(${t("brand.app")})`;
    title.append(textEl("h3", "mining.sectionTitle"), origin);
    header.append(title);
    if (total > 1) {
      const pager = div("pager");
      const busy = deleting === "busy";
      const count = doc.createElement("span");
      appendRuby(doc, count, sayRuby(language, "companion.pageOf", { n: index + 1, total }));
      pager.append(
        iconButton("previous", "companion.prevSentence", () => goTo(index - 1), "round", index === 0 || busy),
        count,
        iconButton("next", "companion.nextSentence", () => goTo(index + 1), "round", busy || loadingMore || (index >= sentences.length - 1 && !hasMoreToLoad())),
      );
      header.append(pager);
    }
    return header;
  };

  function render() {
    const focused = (root.activeElement as HTMLElement | null)?.dataset?.focus;
    body.replaceChildren();
    switch (view.kind) {
      case "empty":
        if (entSeq !== null) body.append(drawNote(textEl("p", "companion.noMined", undefined, "quiet")));
        break;
      case "loading":
        body.append(drawSkeleton());
        break;
      case "failure":
        body.append(drawNote(failureLine(view.failure)));
        break;
      case "sentences": {
        const sentence = sentences[index];
        if (!sentence) {
          body.append(drawNote(textEl("p", "companion.noMined", undefined, "quiet")));
          break;
        }
        body.append(drawHeader());
        if (moreFailed) body.append(textEl("p", "companion.failed", undefined, "error"));
        body.append(drawCard(sentence));
        const lightbox = drawLightbox();
        if (lightbox) body.append(lightbox);
        break;
      }
    }
    if (focused) body.querySelector<HTMLElement>(`[data-focus="${focused}"]`)?.focus();
  }

  const forget = () => {
    wordRun++;
    releaseMedia();
    entSeq = null;
    sentences = [];
    total = 0;
    loadingMore = false;
    moreFailed = false;
    index = 0;
    view = { kind: "empty" };
  };

  return {
    host,
    async showWord(word, force = false, preload) {
      if (!force && entSeq === word && view.kind !== "failure") return;
      forget();
      entSeq = word;
      const run = wordRun;
      if (!api) {
        view = { kind: "failure", failure: "not-served" };
        render();
        return;
      }
      view = { kind: "loading" };
      render();
      // The API reports its own troubles as answers; a throw is one it did not foresee.
      const list = () => api.listMinedSentences(word).catch((): SentencesResult => ({ status: "failed" }));
      let result = await (preload ? preload.list : list());
      if (run !== wordRun) return;
      // A preload that did not work was silent: the one more try, the normal way, is made now.
      if (preload && result.status !== "ok") {
        result = await list();
        if (run !== wordRun) return;
      }
      if (result.status !== "ok") {
        view = { kind: "failure", failure: result.status };
        render();
        return;
      }
      sentences = result.sentences;
      total = Math.max(result.total, sentences.length);
      index = 0;
      view = sentences.length === 0 ? { kind: "empty" } : { kind: "sentences" };
      enterSentence(preload?.snapshot);
    },
    showFailure(failure) {
      forget();
      view = { kind: "failure", failure };
      render();
    },
    clear() {
      forget();
      render();
    },
    setLanguage(next) {
      language = next;
      render();
    },
    setLayout(layout) {
      host.dataset.layout = layout;
    },
    destroy() {
      forget();
      host.remove();
    },
  };
}
