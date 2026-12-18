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

import { highlightTargets, type InterfaceLanguage, type StringKey } from "@vjt/core";
import type { MinedSentence } from "@vjt/api-client";
import { appendRuby } from "./rubyDom.ts";
import { say, sayRuby } from "./settings.ts";
import type { SentencesResult, ServerApi, Trouble } from "./serverApi.ts";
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
  /** For tests: stand-ins for the audio element and for blob URLs, and a shadow root they can look into. */
  createAudio?: (url: string) => PanelAudio;
  blobUrls?: BlobUrls;
  shadowMode?: "open" | "closed";
  /** For tests, whose events are never trusted: which events count as made by the Learner (default: isTrusted). */
  isUserEvent?: (event: Event) => boolean;
}

export interface Panel {
  readonly host: HTMLElement;
  /** Loads and shows the sentences of a JMdict entry. The same entry again is left as it is unless `force`. */
  showWord(entSeq: number, force?: boolean): Promise<void>;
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
// The compact layout keeps the Snapshot beside the sentence, only smaller: a Snapshot is a
// whole window, and cropping it to a strip cuts off the dialogue box at its bottom. Only a
// narrow screen stacks the card, and then the Snapshot keeps its full 16:9 shape.
const COMPACT = ':host([data-layout="compact"])';
const COLUMN = ':host([data-layout="column"])';
const STACKED = `
  .card { flex-direction: column; align-items: stretch; gap: 16px; padding: 16px; }
  .thumb, .thumb-skeleton, ${COMPACT} .thumb, ${COMPACT} .thumb-skeleton, ${COLUMN} .thumb, ${COLUMN} .thumb-skeleton { width: 100%; }
  .sentence { font-size: var(--vjt-lg); }
`;

const STYLE = `
  :host { display: block; margin: 32px 0; }
  /* As wide as MaruMori's answer box on a review page (700px, measured live). */
  ${COMPACT} { width: 100%; max-width: 700px; margin: 16px auto; }
  /* In the right column of a review's info area: the column's width, and a story section's spacing below. */
  ${COLUMN} { margin: 0 0 24px; }
  .panel { color: var(--vjt-text); font-size: var(--vjt-base); line-height: 1.5; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
  .title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 8px; min-width: 0; }
  h3 { margin: 0; color: var(--vjt-title); font-size: var(--vjt-2xl); font-weight: 700; line-height: 2rem; }
  .origin { color: var(--vjt-text); font-size: var(--vjt-base); font-weight: 400; }
  .pager { display: flex; align-items: center; gap: 8px; color: var(--vjt-text); font-size: var(--vjt-sm); }
  .card { display: flex; align-items: flex-start; gap: 20px; padding: 20px; border-radius: 16px; background: var(--vjt-card); }
  .card.note { display: block; }
  .thumb {
    position: relative; display: block; flex: none; width: 200px; aspect-ratio: 16 / 9; padding: 0; overflow: hidden;
    border-radius: 12px; transition: var(--vjt-transition);
  }
  .thumb:hover { transform: translateY(-2px); box-shadow: 0 6px 16px color-mix(in srgb, CanvasText 22%, transparent); }
  .thumb img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: cover; }
  .content { display: flex; flex: 1; flex-direction: column; gap: 12px; min-width: 0; }
  .row { display: flex; align-items: flex-start; gap: 16px; }
  .lines { display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; }
  .sentence { margin: 0; color: var(--vjt-title); font-size: var(--vjt-xl); font-weight: 500; line-height: 1.7; }
  /* Narrower than MaruMori's English keyword chip: Japanese has no spaces, so wide side padding reads as gaps in the sentence. */
  mark { padding: 2px 2px; border-radius: 5px; -webkit-box-decoration-break: clone; box-decoration-break: clone; color: var(--vjt-accent); background: var(--vjt-accent-soft); font-weight: 700; }
  .play {
    display: inline-flex; align-items: center; justify-content: center; flex: none; width: 40px; height: 40px; padding: 10px;
    border-radius: 50%; color: var(--vjt-white); background: var(--vjt-accent); transition: var(--vjt-transition);
  }
  .play:hover:not(:disabled) { filter: brightness(1.1); }
  .source { align-self: flex-start; margin: 0; }
  .translation { display: flex; align-items: flex-start; gap: 8px; padding: 0; color: var(--vjt-title); font-weight: 500; text-align: left; }
  .translation.blurred span { filter: blur(5px); user-select: none; }
  .translation .hint { flex: none; width: 18px; height: 18px; margin-top: 3px; color: var(--vjt-text); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .confirm { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-radius: 12px; background: var(--vjt-red-soft); }
  .confirm p { margin: 0; color: var(--vjt-title); font-weight: 500; }
  .confirm p.quiet { color: var(--vjt-text); font-weight: 400; }
  .confirm .buttons { display: flex; gap: 8px; }
  .skeleton { border-radius: 8px; background: var(--vjt-skeleton); opacity: 0.5; animation: vjt-pulse 1.4s ease-in-out infinite; }
  .thumb-skeleton { flex: none; width: 200px; aspect-ratio: 16 / 9; border-radius: 12px; }
  .bar { height: 16px; }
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
  ${COMPACT} .card { gap: 16px; padding: 16px; }
  ${COMPACT} .thumb, ${COMPACT} .thumb-skeleton { width: 140px; }
  ${COMPACT} .sentence { font-size: var(--vjt-lg); }
  /* Full-size heading and card; the Snapshot is 40% of the card, between 220px and 320px (16:9 shows whole). */
  ${COLUMN} .thumb, ${COLUMN} .thumb-skeleton { width: clamp(220px, 40%, 320px); }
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
  const enterSentence = () => {
    releaseMedia();
    const sentence = current();
    if (!sentence?.hasSnapshot || !api) {
      render();
      return;
    }
    const run = sentenceRun;
    snapshot = { id: sentence.id, status: "loading" };
    render();
    void api.snapshot(sentence.id).then((result) => {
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
    const content = div("content");
    content.append(div("skeleton bar wide"), div("skeleton bar narrow"), div("skeleton bar pill-sized"));
    el.append(div("skeleton thumb-skeleton"), content);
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
    const content = div("content");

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
      } else if (snapshot.status === "loading") {
        const placeholder = div("skeleton thumb-skeleton");
        placeholder.setAttribute("aria-hidden", "true");
        el.append(placeholder);
      } else {
        content.append(textEl("p", "mining.snapshotFailed", undefined, "quiet thumb-note"));
      }
    }

    const row = div("row");
    if (sentence.hasVoiceClip) row.append(drawPlayButton(sentence));
    const lines = div("lines");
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
    lines.append(text);

    if (sentence.translation === null) {
      lines.append(textEl("p", "mining.noTranslation", undefined, "quiet"));
    } else {
      const reveal = doc.createElement("button");
      reveal.type = "button";
      reveal.className = revealed ? "translation" : "translation blurred";
      reveal.dataset.focus = "translation";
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
      reveal.addEventListener("click", () => {
        revealed = !revealed;
        render();
      });
      lines.append(reveal);
    }
    row.append(lines);
    content.append(row);

    if (sentence.source !== "") {
      const source = doc.createElement("p");
      source.className = "source pill purple";
      appendRuby(doc, source, sayRuby(language, "mining.source", { source: sentence.source }));
      content.append(source);
    }
    if (voice?.id === sentence.id && voice.status === "error") content.append(textEl("p", "mining.voiceClipFailed", undefined, "error"));

    if (deleteFailure) {
      content.append(deleteFailure === "failed" ? textEl("p", "companion.deleteFailed", undefined, "error") : failureLine(deleteFailure, "error"));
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
      content.append(actions);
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
      content.append(confirm);
    }
    el.append(content);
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
    async showWord(word, force = false) {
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
      const result = await api.listMinedSentences(word).catch((): SentencesResult => ({ status: "failed" }));
      if (run !== wordRun) return;
      if (result.status !== "ok") {
        view = { kind: "failure", failure: result.status };
        render();
        return;
      }
      sentences = result.sentences;
      total = Math.max(result.total, sentences.length);
      index = 0;
      view = sentences.length === 0 ? { kind: "empty" } : { kind: "sentences" };
      enterSentence();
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
