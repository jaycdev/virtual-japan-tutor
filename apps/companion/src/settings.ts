// The Companion's settings, kept small and in the userscript manager's own storage for this
// script (GM_setValue), on this browser only: the Interface Language it speaks, whether the
// panel shows on a review before the Learner has answered, and the Device Token prompt.
//
// The issue says the language comes from the Learner's web settings on the server. The web
// app keeps its Interface Language per device (GLOSSARY), so there is no server setting to
// read; the Companion has its own choice, set from the manager's menu.

import {
  interfaceLanguageOptions,
  parseInterfaceLanguage,
  translate,
  translatePlain,
  type InterfaceLanguage,
  type RubyText,
  type StringKey,
} from "@vjt/core";
import type { Gm } from "./gm.ts";

const LANGUAGE_KEY = "language";
const SHOW_BEFORE_KEY = "showBeforeAnswer";

/** The Interface Language the Companion speaks: English until the Learner chooses another. */
export async function readLanguage(gm: Gm): Promise<InterfaceLanguage> {
  return parseInterfaceLanguage(await gm.getValue(LANGUAGE_KEY, null));
}

export async function writeLanguage(gm: Gm, language: InterfaceLanguage): Promise<void> {
  await gm.setValue(LANGUAGE_KEY, language);
}

/** The language's name in itself, as the menu and the web app's picker show it. */
export function languageLabel(language: InterfaceLanguage): string {
  return interfaceLanguageOptions.find((option) => option.value === language)?.label ?? language;
}

/** Whether a review shows the panel before the Learner has answered. Off unless chosen. */
export async function readShowBeforeAnswer(gm: Gm): Promise<boolean> {
  return (await gm.getValue(SHOW_BEFORE_KEY, null)) === "1";
}

export async function writeShowBeforeAnswer(gm: Gm, show: boolean): Promise<void> {
  await gm.setValue(SHOW_BEFORE_KEY, show ? "1" : null);
}

type Params = Record<string, string | number>;

/** The words of a table entry in `language`, as plain text (furigana left out). */
export function say(language: InterfaceLanguage, key: StringKey, params?: Params): string {
  return translatePlain(language, key, params);
}

/** The words of a table entry as base text and readings, for drawing furigana as ruby. */
export function sayRuby(language: InterfaceLanguage, key: StringKey, params?: Params): RubyText {
  return translate(language, key, params);
}

/**
 * Asks the Learner for the Device Token. Null when they cancel (nothing changes); an empty
 * answer is a token to forget. The prompt is the browser's own, so the token is typed or
 * pasted into the browser and straight into the manager's storage, never into MaruMori's page.
 */
export function promptForToken(win: Pick<Window, "prompt">, language: InterfaceLanguage): string | null {
  return win.prompt(say(language, "companion.tokenPrompt"), "");
}
