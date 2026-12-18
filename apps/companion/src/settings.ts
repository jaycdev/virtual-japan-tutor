// The Companion's settings, kept small: the Interface Language it speaks, and the Device Token
// prompt. Part 2 can grow this (the "show before answering" option, a settings control on the
// panel) behind the same two functions.

import { parseInterfaceLanguage, translatePlain, type InterfaceLanguage, type StringKey } from "@vjt/core";
import type { Gm } from "./gm.ts";

const LANGUAGE_KEY = "language";

/**
 * The Interface Language the Companion speaks. English until a setting says otherwise: the
 * Learner's language setting lives in the web app on the server, and reading it from there
 * is part 2's work (issue #153). The value is read from the manager's storage so that work
 * has one place to write it.
 */
export async function readLanguage(gm: Gm): Promise<InterfaceLanguage> {
  return parseInterfaceLanguage(await gm.getValue(LANGUAGE_KEY, null));
}

/** The words of a table entry in `language`, as plain text. */
export function say(language: InterfaceLanguage, key: StringKey, params?: Record<string, string | number>): string {
  return translatePlain(language, key, params);
}

/**
 * Asks the Learner for the Device Token. Null when they cancel (nothing changes); an empty
 * answer is a token to forget. The prompt is the browser's own, so the token is typed or
 * pasted into the browser and straight into the manager's storage, never into MaruMori's page.
 */
export function promptForToken(win: Pick<Window, "prompt">, language: InterfaceLanguage): string | null {
  return win.prompt(say(language, "companion.tokenPrompt"), "");
}
