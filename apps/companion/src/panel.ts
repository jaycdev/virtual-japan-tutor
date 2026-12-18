// The panel: a word's Mined Sentences on MaruMori's own page, newest first, one at a time.
//
// It lives in a shadow root, so MaruMori's styles cannot reach it and its own cannot leak out
// (MaruMori's class names are hashed and change with every deploy, so nothing here selects by
// them). It is drawn by hand, with no framework, to keep the userscript small: `render()`
// rebuilds the shadow root's content from the panel's state, and the media (blob URLs for the
// Snapshot and the Voice Clip) live outside it, so a redraw never loads them again.
//
// Media come through the server API with the Device Token (serverApi.ts), only for the
// sentence on show, and are given back (blob URLs revoked, audio stopped) when the sentence
// or the word changes or the panel goes away.

import { highlightTargets, type InterfaceLanguage, type RubyText, type StringKey } from "@vjt/core";
import type { MinedSentence } from "@vjt/api-client";
import { say, sayRuby } from "./settings.ts";
import type { SentencesResult, ServerApi, Trouble } from "./serverApi.ts";
import type { Theme } from "./theme.ts";

/** The element the panel lives in, found by this id. */
export const PANEL_ID = "vjt-companion-panel";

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

export interface PanelOptions {
  doc: Document;
  /** Null when this copy was not served by a server: the panel then only says so. */
  api: ServerApi | null;
  /** The server's origin, as written into the script (the Mining Library link goes there). */
  serverOrigin: string;
  language: InterfaceLanguage;
  theme: Theme;
  /** The Learner wants to set the Device Token (the existing prompt). */
  onSetToken(): void;
  /** For tests: stand-ins for the audio element and for blob URLs. */
  createAudio?: (url: string) => PanelAudio;
  blobUrls?: BlobUrls;
}

export interface Panel {
  readonly host: HTMLElement;
  /** Loads and shows the sentences of a JMdict entry. The same entry again is left as it is unless `force`. */
  showWord(entSeq: number, force?: boolean): Promise<void>;
  /** Says why there is nothing to show: this copy was not served by a server, or MaruMori's page could not be read. */
  showFailure(failure: "not-served" | "failed"): void;
  /** Forgets the word and gives back its media; the host stays where it is. */
  clear(): void;
  setLanguage(language: InterfaceLanguage): void;
  setTheme(theme: Theme): void;
  /** Gives everything back and takes the host off the page. */
  destroy(): void;
}

// The colours, in one place. They are CSS custom properties built from the browser's system
// colours (which follow `color-scheme`) and are tinted over whatever MaruMori's page has
// behind the panel, so the panel fits both its themes without a hardcoded colour. The theme
// is MaruMori's own (the class on <html>), passed in as `data-theme` on the host.
const STYLE = `
  :host {
    display: block; margin: 16px 0; font: inherit; color-scheme: light;
    --vjt-fg: CanvasText;
    --vjt-muted: color-mix(in srgb, CanvasText 62%, transparent);
    --vjt-surface: color-mix(in srgb, CanvasText 5%, transparent);
    --vjt-border: color-mix(in srgb, CanvasText 16%, transparent);
    --vjt-accent: AccentColor;
    --vjt-mark: color-mix(in srgb, AccentColor 32%, transparent);
    --vjt-danger: color-mix(in srgb, red 78%, CanvasText);
    --vjt-overlay: color-mix(in srgb, Canvas 82%, transparent);
  }
  :host([data-theme="dark"]) { color-scheme: dark; }
  * { box-sizing: border-box; }
  .panel { color: var(--vjt-fg); font-size: 0.9375rem; line-height: 1.5; }
  .quiet { margin: 0; color: var(--vjt-muted); font-size: 0.875rem; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
  h3 { margin: 0; font-size: 0.8125rem; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--vjt-muted); }
  .pager { display: flex; align-items: center; gap: 4px; color: var(--vjt-muted); font-size: 0.8125rem; }
  .card { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--vjt-border); border-radius: 10px; background: var(--vjt-surface); }
  button, a.link {
    font: inherit; color: inherit; background: none; border: 1px solid transparent; border-radius: 6px;
    padding: 2px 8px; cursor: pointer; text-decoration: none;
  }
  button:hover:not(:disabled), a.link:hover { background: var(--vjt-surface); border-color: var(--vjt-border); }
  button:focus-visible, a.link:focus-visible { outline: 2px solid var(--vjt-accent); outline-offset: 1px; }
  button:disabled { opacity: 0.4; cursor: default; }
  a.link, button.link { color: var(--vjt-accent); }
  .thumb { align-self: flex-start; padding: 0; border: 1px solid var(--vjt-border); border-radius: 8px; overflow: hidden; line-height: 0; }
  .thumb img { display: block; width: 144px; height: 80px; object-fit: cover; }
  .thumb-note { color: var(--vjt-muted); font-size: 0.8125rem; }
  .row { display: flex; align-items: flex-start; gap: 8px; }
  .sentence { flex: 1; min-width: 0; margin: 0; font-size: 1.125rem; }
  mark { background: var(--vjt-mark); color: inherit; border-radius: 3px; padding: 0 2px; font-weight: 600; }
  .play { flex: none; min-width: 32px; }
  .source { margin: 0; color: var(--vjt-muted); font-size: 0.8125rem; }
  .translation { text-align: left; padding: 0; border-radius: 4px; color: var(--vjt-muted); font-style: italic; }
  .translation.blurred span { filter: blur(5px); user-select: none; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .danger { color: var(--vjt-danger); }
  .confirm { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid var(--vjt-danger); border-radius: 8px; }
  .confirm p { margin: 0; }
  .confirm .buttons { display: flex; gap: 8px; }
  .error { margin: 0; color: var(--vjt-danger); font-size: 0.8125rem; }
  .lightbox { position: fixed; inset: 0; z-index: 2147483647; display: flex; align-items: center; justify-content: center; padding: 24px; background: var(--vjt-overlay); }
  .lightbox img { max-width: 100%; max-height: 100%; border-radius: 8px; border: 1px solid var(--vjt-border); }
  .lightbox button { position: absolute; top: 12px; right: 12px; background: var(--vjt-surface); border-color: var(--vjt-border); }
`;

type Failure = Trouble["status"] | "not-served";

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
  "not-served": "companion.notFromServer",
};

export function createPanel(options: PanelOptions): Panel {
  const { doc, api, serverOrigin, onSetToken } = options;
  const blobUrls = options.blobUrls ?? defaultBlobUrls;
  const createAudio = options.createAudio ?? defaultAudio;
  let language = options.language;

  const host = doc.createElement("div");
  host.id = PANEL_ID;
  host.dataset.theme = options.theme;
  const root = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = STYLE;
  const body = doc.createElement("div");
  body.className = "panel";
  root.append(style, body);

  // — State. —
  let view: { kind: "empty" } | { kind: "loading" } | { kind: "failure"; failure: Failure } | { kind: "sentences" } = { kind: "empty" };
  let entSeq: number | null = null;
  let sentences: MinedSentence[] = [];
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
  const t = (key: StringKey, params?: Record<string, string | number>) => say(language, key, params);
  const appendRuby = (parent: Node, text: RubyText) => {
    for (const segment of text) {
      if (segment.ruby === undefined) {
        parent.appendChild(doc.createTextNode(segment.text));
      } else {
        const ruby = doc.createElement("ruby");
        ruby.append(doc.createTextNode(segment.text));
        const reading = doc.createElement("rt");
        reading.textContent = segment.ruby;
        ruby.append(reading);
        parent.appendChild(ruby);
      }
    }
  };
  /** An element whose text is a table entry (with furigana when the language has it). */
  const textEl = <K extends keyof HTMLElementTagNameMap>(tag: K, key: StringKey, params?: Record<string, string | number>, className?: string) => {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    appendRuby(el, sayRuby(language, key, params));
    return el;
  };
  const button = (key: StringKey, onClick: () => void, className = "", focusKey = key as string, params?: Record<string, string | number>) => {
    const el = textEl("button", key, params, className);
    el.type = "button";
    el.dataset.focus = focusKey;
    el.addEventListener("click", onClick);
    return el;
  };
  /** A button whose label is a glyph and whose name is a table entry. */
  const iconButton = (glyph: string, label: StringKey, onClick: () => void, className = "", disabled = false) => {
    const el = doc.createElement("button");
    el.type = "button";
    el.className = className;
    el.textContent = glyph;
    el.dataset.focus = label;
    el.setAttribute("aria-label", t(label));
    el.disabled = disabled;
    el.addEventListener("click", onClick);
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
  const failureLine = (failure: Failure, className = "quiet") => {
    const line = textEl("p", TROUBLE_LINES[failure], undefined, className);
    if (failure === "no-token" || failure === "refused") {
      line.append(doc.createTextNode(" "));
      line.append(button("companion.menuSetToken", onSetToken, "link"));
    }
    return line;
  };

  const drawCard = (sentence: MinedSentence): HTMLElement => {
    const card = doc.createElement("div");
    card.className = "card";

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
        card.append(thumb);
      } else if (snapshot.status === "error") {
        card.append(textEl("p", "mining.snapshotFailed", undefined, "thumb-note"));
      }
    }

    const row = doc.createElement("div");
    row.className = "row";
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
    row.append(text);
    if (sentence.hasVoiceClip) {
      const mine = voice?.id === sentence.id ? voice.status : "idle";
      const active = mine === "loading" || mine === "playing";
      row.append(
        iconButton(mine === "playing" ? "■" : mine === "loading" ? "…" : "▶", active ? "mining.voiceClipStop" : "mining.voiceClipPlay", () => void toggleVoice(), "play"),
      );
    }
    card.append(row);
    if (voice?.id === sentence.id && voice.status === "error") card.append(textEl("p", "mining.voiceClipFailed", undefined, "error"));

    if (sentence.source !== "") {
      const source = doc.createElement("p");
      source.className = "source";
      appendRuby(source, sayRuby(language, "mining.source", { source: sentence.source }));
      card.append(source);
    }

    if (sentence.translation === null) {
      card.append(textEl("p", "mining.noTranslation", undefined, "source"));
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
      reveal.addEventListener("click", () => {
        revealed = !revealed;
        render();
      });
      card.append(reveal);
    }

    if (deleteFailure) {
      card.append(deleteFailure === "failed" ? textEl("p", "companion.deleteFailed", undefined, "error") : failureLine(deleteFailure, "error"));
    }

    if (deleting === "no") {
      const actions = doc.createElement("div");
      actions.className = "actions";
      const edit = textEl("a", "companion.editInLibrary", undefined, "link");
      edit.href = `${serverOrigin}/mining?word=${entSeq ?? ""}`;
      edit.target = "_blank";
      edit.rel = "noopener noreferrer";
      actions.append(
        edit,
        button("mining.delete", () => {
          deleting = "asking";
          deleteFailure = null;
          render();
        }, "danger"),
      );
      card.append(actions);
    } else {
      const confirm = doc.createElement("div");
      confirm.className = "confirm";
      confirm.setAttribute("role", "group");
      confirm.setAttribute("aria-label", t("mining.deleteTitle"));
      const buttons = doc.createElement("div");
      buttons.className = "buttons";
      const yes = button("mining.delete", () => void confirmDelete(), "danger", "confirm-delete");
      const no = button("mining.deleteKeep", () => {
        deleting = "no";
        render();
      });
      yes.disabled = no.disabled = deleting === "busy";
      buttons.append(yes, no);
      confirm.append(textEl("p", "mining.deleteTitle"), textEl("p", "mining.deleteBody", { text: sentence.text }, "quiet"), buttons);
      card.append(confirm);
    }
    return card;
  };

  const drawLightbox = (): HTMLElement | null => {
    if (!enlarged || snapshot?.status !== "ready") return null;
    const overlay = doc.createElement("div");
    overlay.className = "lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", t("mining.snapshotAlt"));
    const img = doc.createElement("img");
    img.src = snapshot.url;
    img.alt = t("mining.snapshotAlt");
    overlay.append(img, iconButton("×", "mining.snapshotCloseAria", closeLightbox));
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

  function render() {
    const focused = (root.activeElement as HTMLElement | null)?.dataset?.focus;
    body.replaceChildren();
    switch (view.kind) {
      case "empty":
        if (entSeq !== null) body.append(textEl("p", "companion.noMined", undefined, "quiet"));
        break;
      case "loading":
        body.append(textEl("p", "companion.loading", undefined, "quiet"));
        break;
      case "failure":
        body.append(failureLine(view.failure));
        break;
      case "sentences": {
        const sentence = sentences[index];
        if (!sentence) {
          body.append(textEl("p", "companion.noMined", undefined, "quiet"));
          break;
        }
        const header = doc.createElement("header");
        header.append(textEl("h3", "mining.sectionTitle"));
        if (sentences.length > 1) {
          const pager = doc.createElement("div");
          pager.className = "pager";
          const count = doc.createElement("span");
          appendRuby(count, sayRuby(language, "companion.pageOf", { n: index + 1, total: sentences.length }));
          pager.append(
            iconButton("‹", "companion.prevSentence", () => goTo(index - 1), "", index === 0),
            count,
            iconButton("›", "companion.nextSentence", () => goTo(index + 1), "", index === sentences.length - 1),
          );
          header.append(pager);
        }
        body.append(header, drawCard(sentence));
        const lightbox = drawLightbox();
        if (lightbox) body.append(lightbox);
        break;
      }
    }
    if (focused) body.querySelector<HTMLElement>(`[data-focus="${focused}"]`)?.focus();
  }

  function goTo(next: number) {
    if (next < 0 || next >= sentences.length || next === index) return;
    index = next;
    enterSentence();
  }

  const forget = () => {
    wordRun++;
    releaseMedia();
    entSeq = null;
    sentences = [];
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
    setTheme(next) {
      host.dataset.theme = next;
    },
    destroy() {
      forget();
      host.remove();
    },
  };
}
