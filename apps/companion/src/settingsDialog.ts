// The Companion's settings, in one small dialog the Companion draws itself, opened by the one
// entry in the userscript manager's menu ("Companion settings…") and by the panel's "Set Device
// Token" action: the Device Token (save or clear), the Interface Language, and the two review
// options. A change applies the moment it is made; the dialog only reports it (the Companion
// keeps it), and closes on Escape, on a click on the backdrop or with its Close button.
//
// The browser's own prompt() is a function of the page's window, which MaruMori's own scripts
// (or anything injected into them) can replace, so a token typed into it could be handed to
// them. The dialog is drawn in a closed shadow root and its keyboard and paste events stop at
// it, so the page's scripts cannot reach its input or hear the token being typed through the
// usual listeners (and MaruMori's own shortcuts never hear a key typed here). That is a
// hardening, not a promise: a script in the page that listens in the capture phase before the
// event reaches the dialog could still see key presses, which is why the script also asks the
// manager to isolate it from the page (@sandbox DOM in header.ts). Nothing is typed into
// MaruMori's own fields. The saved token is never shown back, only whether there is one.

import { interfaceLanguageOptions, parseInterfaceLanguage, type InterfaceLanguage, type StringKey } from "@vjt/core";
import { appendRuby } from "./rubyDom.ts";
import { languageLabel, say, sayRuby } from "./settings.ts";
import { BASE_STYLE } from "./styles.ts";

/** The element the dialog lives in, found by this id. */
export const SETTINGS_DIALOG_ID = "vjt-companion-settings";

/** The choices the dialog shows, as the Companion has them now. */
export interface CompanionSettings {
  language: InterfaceLanguage;
  showBeforeAnswer: boolean;
  preload: boolean;
}

export interface SettingsDialogOptions {
  doc: Document;
  settings: CompanionSettings;
  /** Whether a Device Token is saved now. */
  hasToken: boolean;
  /** Keeps a token the Learner entered (trimmed, not empty). Says whether it was kept. */
  onSaveToken(token: string): Promise<boolean>;
  /** Forgets the token. Says whether it was forgotten. */
  onClearToken(): Promise<boolean>;
  onLanguage(language: InterfaceLanguage): void;
  onShowBeforeAnswer(show: boolean): void;
  onPreload(preload: boolean): void;
  /** For tests, which look inside the shadow root. */
  shadowMode?: "open" | "closed";
  /** For tests, whose events are never trusted: which events count as made by the Learner (default: isTrusted). */
  isUserEvent?: (event: Event) => boolean;
}

// A MaruMori modal: its own panel colour, rounded, the field on the input colour with the
// accent as its focus ring, and the blue gradient on the one button that matters.
const STYLE = `
  :host { position: fixed; z-index: 2147483647; inset: 0; display: flex; align-items: flex-start; justify-content: center; padding: 8vh 16px 0; background: var(--vjt-backdrop); }
  .dialog { display: flex; flex-direction: column; gap: 20px; width: min(460px, 100%); max-height: 84vh; overflow-y: auto; padding: 24px; border-radius: 16px; background: var(--vjt-modal); color: var(--vjt-text); font-size: var(--vjt-base); line-height: 1.5; }
  h2 { margin: 0; color: var(--vjt-title); font-size: var(--vjt-xl); font-weight: 700; }
  fieldset { display: flex; flex-direction: column; gap: 8px; min-width: 0; margin: 0; padding: 0; border: 0; }
  legend, .heading { display: block; padding: 0; margin: 0 0 8px; color: var(--vjt-title); font-weight: 500; }
  .token { display: flex; flex-direction: column; gap: 8px; }
  .dialog:focus { outline: none; }
  input[type="password"] { display: block; width: 100%; padding: 10px 12px; font: inherit; color: var(--vjt-title); background: var(--vjt-input); border: 1px solid transparent; border-radius: 8px; transition: var(--vjt-transition); }
  input[type="password"]:focus-visible { outline: 2px solid var(--vjt-accent); outline-offset: 0; }
  .choice { display: flex; align-items: flex-start; gap: 10px; color: var(--vjt-title); cursor: pointer; }
  .choice input { flex: none; width: 18px; height: 18px; margin: 3px 0 0; accent-color: var(--vjt-accent); }
  .note { margin-inline-start: 28px; }
  .note.off { opacity: 0.6; }
  .buttons { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
  .clear { padding: 8px 16px; border-radius: 8px; color: var(--vjt-red); transition: var(--vjt-transition); }
  .clear:hover { background: var(--vjt-red-soft); }
  .close { padding: 8px 16px; border-radius: 8px; color: var(--vjt-text); transition: var(--vjt-transition); }
  .close:hover { color: var(--vjt-title); background: var(--vjt-accent-soft); }
  .save { padding: 8px 20px; border-radius: 8px; color: var(--vjt-white); background: var(--vjt-gradient); font-weight: 600; transition: var(--vjt-transition); }
  .save:hover { filter: brightness(1.08); }
`;

/** Events a page-level listener might use to read a token as it is typed or pasted, or to run MaruMori's own shortcuts. */
const KEPT_IN = [
  "keydown",
  "keyup",
  "keypress",
  "input",
  "beforeinput",
  "textInput",
  "compositionstart",
  "compositionupdate",
  "compositionend",
  "paste",
  "copy",
  "cut",
] as const;

/** What Tab can reach in the dialog. */
const FOCUSABLE = "input:not(:disabled), button:not(:disabled)";

const open = new WeakMap<Document, { closed: Promise<void>; close(): void; host: HTMLElement }>();

/** Takes the dialog away if it is open (the Companion was stopped). */
export function closeSettingsDialog(doc: Document): void {
  open.get(doc)?.close();
}

/**
 * Shows the dialog and resolves when it is closed. Asking again while it is open gives the same
 * answer (and leaves the dialog as it is).
 */
export function openSettingsDialog(options: SettingsDialogOptions): Promise<void> {
  const { doc, shadowMode = "closed", isUserEvent = (event: Event) => event.isTrusted } = options;
  const existing = open.get(doc);
  if (existing?.host.isConnected) return existing.closed;
  // A dialog the page took away (its host is no longer in the document) is let go, and a new one is made.
  existing?.close();

  let close: () => void = () => undefined;
  let dialogHost: HTMLElement | null = null;
  const closed = new Promise<void>((resolve) => {
    let { language, showBeforeAnswer, preload } = options.settings;
    let hasToken = options.hasToken;
    /** What was typed into the token field, kept while the dialog is drawn again. */
    let typed = "";
    /** The token could not be kept (the manager withheld a permission). */
    let notSaved = false;

    const host = doc.createElement("div");
    host.id = SETTINGS_DIALOG_ID;
    dialogHost = host;
    const root = host.attachShadow({ mode: shadowMode });
    const style = doc.createElement("style");
    style.textContent = BASE_STYLE + STYLE;
    const dialog = doc.createElement("div");
    dialog.className = "dialog";
    dialog.tabIndex = -1;
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    root.append(style, dialog);

    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string) => {
      const created = doc.createElement(tag);
      if (className) created.className = className;
      return created;
    };
    /** An element whose text is a table entry (with furigana when the language has it). */
    const words = <K extends keyof HTMLElementTagNameMap>(tag: K, key: StringKey, className?: string) => {
      const created = el(tag, className);
      appendRuby(doc, created, sayRuby(language, key));
      return created;
    };

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        finish();
      }
    };
    function finish() {
      doc.removeEventListener("keydown", onEscape, true);
      host.remove();
      open.delete(doc);
      resolve();
    }
    close = finish;

    /** A checkbox with its label; a change is reported at once. */
    const toggle = (key: StringKey, focus: string, checked: boolean, onChange: (on: boolean) => void) => {
      const label = el("label", "choice");
      const box = el("input");
      box.type = "checkbox";
      box.checked = checked;
      box.dataset.focus = focus;
      box.addEventListener("change", () => onChange(box.checked));
      label.append(box, words("span", key));
      return label;
    };

    /** Saves or clears the token, then draws the dialog as it is now: with a note if the manager would not keep it. */
    const applyToken = async (work: () => Promise<boolean>, saved: boolean) => {
      let worked = false;
      try {
        worked = await work();
      } catch {
        // The Companion reports its own failures as `false`; a throw is one it did not foresee.
      }
      notSaved = !worked;
      if (worked) {
        typed = "";
        hasToken = saved;
      }
      draw();
    };

    const drawToken = (): HTMLElement => {
      // Not a <form>: a submitted password form is what makes a browser offer to save the token as a marumori.io login.
      const section = el("div", "token");
      const label = el("label");
      const input = el("input");
      // A password field: the token is a secret, and it is not shown over the Learner's shoulder.
      input.type = "password";
      input.autocomplete = "new-password";
      input.spellcheck = false;
      input.value = typed;
      input.dataset.focus = "token";
      input.addEventListener("input", () => {
        typed = input.value;
      });
      // The token is only ever what was typed or pasted into the field, by the Learner.
      const save = () => {
        const token = typed.trim();
        if (token !== "") void applyToken(() => options.onSaveToken(token), true);
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.isComposing && isUserEvent(event)) save();
      });
      label.append(words("span", "companion.settingsToken", "heading"), input);

      const statusKey: StringKey = notSaved ? "companion.tokenNotSaved" : hasToken ? "companion.tokenSaved" : "companion.tokenNone";
      const status = words("p", statusKey, notSaved ? "error" : "quiet");
      status.setAttribute("role", "status");

      const buttons = el("div", "buttons");
      if (hasToken) {
        const clear = words("button", "companion.tokenClear", "clear");
        clear.type = "button";
        clear.dataset.focus = "clear";
        clear.addEventListener("click", (event) => {
          if (isUserEvent(event)) void applyToken(() => options.onClearToken(), false);
        });
        buttons.append(clear);
      }
      const saveButton = words("button", "mining.save", "save");
      saveButton.type = "button";
      saveButton.dataset.focus = "save";
      saveButton.addEventListener("click", (event) => {
        if (isUserEvent(event)) save();
      });
      buttons.append(saveButton);

      section.append(label, words("p", "companion.tokenPrompt", "quiet"), status, buttons);
      return section;
    };

    const drawLanguage = (): HTMLElement => {
      const group = el("fieldset");
      group.append(words("legend", "companion.settingsLanguage"));
      for (const option of interfaceLanguageOptions) {
        const label = el("label", "choice");
        const radio = el("input");
        radio.type = "radio";
        radio.name = "language";
        radio.value = option.value;
        radio.checked = option.value === language;
        radio.dataset.focus = `language-${option.value}`;
        radio.addEventListener("change", () => {
          if (!radio.checked) return;
          language = parseInterfaceLanguage(option.value);
          options.onLanguage(language);
          draw();
        });
        const name = el("span");
        name.textContent = languageLabel(option.value);
        label.append(radio, name);
        group.append(label);
      }
      return group;
    };

    const drawReviews = (): HTMLElement => {
      const group = el("fieldset");
      group.append(
        words("legend", "companion.settingsReviews"),
        toggle("companion.showBeforeAnswer", "show-before", showBeforeAnswer, (on) => {
          showBeforeAnswer = on;
          options.onShowBeforeAnswer(on);
          draw();
        }),
        toggle("companion.preload", "preload", preload, (on) => {
          preload = on;
          options.onPreload(on);
        }),
        // Preloading changes nothing while the panel shows before the answer: said, and dimmed, then.
        words("p", "companion.preloadNote", showBeforeAnswer ? "quiet note off" : "quiet note"),
      );
      return group;
    };

    function draw() {
      const active = root.activeElement as HTMLElement | null;
      const focused = active?.dataset?.focus;
      dialog.setAttribute("aria-label", say(language, "companion.settingsTitle"));
      const close = words("button", "common.close", "close");
      close.type = "button";
      close.dataset.focus = "close";
      close.addEventListener("click", finish);
      const footer = el("div", "buttons");
      footer.append(close);
      dialog.replaceChildren(words("h2", "companion.settingsTitle"), drawToken(), drawLanguage(), drawReviews(), footer);
      // Focus stays in the dialog: on the same control, or on the dialog itself when that control is gone
      // (Clear removes itself), so the next key never lands on MaruMori's page.
      if (active) {
        const same = focused ? root.querySelector<HTMLElement>(`[data-focus="${focused}"]`) : null;
        (same ?? dialog).focus();
      }
    }

    /** Tab goes round the dialog's own controls: it never moves on into MaruMori's page. */
    const keepTabInside = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      const active = root.activeElement;
      const outside = active === null || active === dialog;
      if (event.shiftKey ? outside || active === first : active === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (outside) {
        event.preventDefault();
        first.focus();
      }
    };

    for (const type of KEPT_IN) dialog.addEventListener(type, (event) => event.stopPropagation());
    // A click inside the shadow root reaches the host retargeted to the host, so the dialog
    // keeps its clicks to itself and only a click on the backdrop closes it.
    dialog.addEventListener("keydown", keepTabInside);
    dialog.addEventListener("click", (event) => event.stopPropagation());
    host.addEventListener("click", (event) => {
      if (event.target === host) finish();
    });
    doc.addEventListener("keydown", onEscape, true);

    draw();
    (doc.body ?? doc.documentElement).append(host);
    root.querySelector<HTMLElement>('[data-focus="token"]')?.focus();
  });
  if (dialogHost) open.set(doc, { closed, close, host: dialogHost });
  return closed;
}
