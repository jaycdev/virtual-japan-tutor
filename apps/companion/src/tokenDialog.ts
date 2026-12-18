// Asking the Learner for the Device Token, in a small dialog the Companion draws itself.
//
// The browser's own prompt() is a function of the page's window, which MaruMori's own scripts
// (or anything injected into them) can replace, so a token typed into it could be handed to
// them. The dialog is drawn in a closed shadow root and its keyboard and paste events stop at
// it, so the page's scripts cannot reach its input or hear the token being typed through the
// usual listeners. That is a hardening, not a promise: a script in the page that listens in the
// capture phase before the event reaches the dialog could still see key presses, which is why
// the script also asks the manager to isolate it from the page (@sandbox DOM in header.ts).
// Nothing is typed into MaruMori's own fields.

import type { InterfaceLanguage } from "@vjt/core";
import { appendRuby } from "./rubyDom.ts";
import { say, sayRuby } from "./settings.ts";
import { BASE_STYLE } from "./styles.ts";

/** The element the dialog lives in, found by this id. */
export const TOKEN_DIALOG_ID = "vjt-companion-token-dialog";

export interface TokenDialogOptions {
  doc: Document;
  language: InterfaceLanguage;
  /** For tests, which look inside the shadow root. */
  shadowMode?: "open" | "closed";
  /** For tests, whose events are never trusted: which events count as made by the Learner (default: isTrusted). */
  isUserEvent?: (event: Event) => boolean;
}

// A MaruMori modal: its own panel colour, rounded, the field on the input colour with the
// accent as its focus ring, and the blue gradient on the one button that matters.
const STYLE = `
  :host { position: fixed; z-index: 2147483647; inset: 0; display: flex; align-items: flex-start; justify-content: center; padding: 15vh 16px 0; background: var(--vjt-backdrop); }
  form { display: flex; flex-direction: column; gap: 16px; width: min(420px, 100%); padding: 24px; border-radius: 16px; background: var(--vjt-modal); color: var(--vjt-text); font-size: var(--vjt-base); line-height: 1.5; }
  label { display: block; color: var(--vjt-title); font-weight: 500; }
  input { display: block; width: 100%; margin-top: 8px; padding: 10px 12px; font: inherit; color: var(--vjt-title); background: var(--vjt-input); border: 1px solid transparent; border-radius: 8px; transition: var(--vjt-transition); }
  input:focus-visible { outline: 2px solid var(--vjt-accent); outline-offset: 0; }
  .buttons { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
  .cancel { padding: 8px 16px; border-radius: 8px; color: var(--vjt-text); transition: var(--vjt-transition); }
  .cancel:hover { color: var(--vjt-title); background: var(--vjt-accent-soft); }
  .save { padding: 8px 20px; border-radius: 8px; color: var(--vjt-white); background: var(--vjt-gradient); font-weight: 600; transition: var(--vjt-transition); }
  .save:hover { filter: brightness(1.08); }
`;

/** Events a page-level listener might use to read a token as it is typed or pasted. */
const KEPT_IN = ["keydown", "keyup", "keypress", "input", "beforeinput", "paste", "copy", "cut"] as const;

const open = new WeakMap<Document, Promise<string | null>>();

/**
 * Shows the dialog and resolves with what the Learner entered (trimmed; empty means forget the
 * token), or null when they cancel. Asking again while it is open gives the same answer.
 */
export function openTokenDialog({ doc, language, shadowMode = "closed", isUserEvent = (event) => event.isTrusted }: TokenDialogOptions): Promise<string | null> {
  const existing = open.get(doc);
  if (existing) return existing;

  const answer = new Promise<string | null>((resolve) => {
    const host = doc.createElement("div");
    host.id = TOKEN_DIALOG_ID;
    const root = host.attachShadow({ mode: shadowMode });
    const style = doc.createElement("style");
    style.textContent = BASE_STYLE + STYLE;

    const form = doc.createElement("form");
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    form.setAttribute("aria-label", say(language, "companion.menuSetToken"));
    const label = doc.createElement("label");
    appendRuby(doc, label, sayRuby(language, "companion.tokenPrompt"));
    const input = doc.createElement("input");
    // A password field: the token is a secret, and it is not shown over the Learner's shoulder.
    input.type = "password";
    input.autocomplete = "off";
    input.spellcheck = false;
    label.append(input);

    const buttons = doc.createElement("div");
    buttons.className = "buttons";
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "cancel";
    appendRuby(doc, cancel, sayRuby(language, "common.cancel"));
    const save = doc.createElement("button");
    save.type = "submit";
    save.className = "save";
    appendRuby(doc, save, sayRuby(language, "mining.save"));
    buttons.append(cancel, save);
    form.append(label, buttons);
    root.append(style, form);

    const finish = (value: string | null) => {
      doc.removeEventListener("keydown", onEscape, true);
      host.remove();
      open.delete(doc);
      resolve(value);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        finish(null);
      }
    };
    for (const type of KEPT_IN) form.addEventListener(type, (event) => event.stopPropagation());
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      // The token is only ever what was typed or pasted into the field, by the Learner.
      if (isUserEvent(event)) finish(input.value.trim());
    });
    cancel.addEventListener("click", () => finish(null));
    // A click inside the shadow root reaches the host retargeted to the host, so the form
    // keeps its clicks to itself and only a click on the backdrop closes the dialog.
    form.addEventListener("click", (event) => event.stopPropagation());
    host.addEventListener("click", (event) => {
      if (event.target === host) finish(null);
    });
    doc.addEventListener("keydown", onEscape, true);

    (doc.body ?? doc.documentElement).append(host);
    input.focus();
  });
  open.set(doc, answer);
  return answer;
}
