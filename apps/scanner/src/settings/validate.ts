// Checking what the Learner types in the settings window, for an answer before Save is
// pressed. Rust (src-tauri/src/settings.rs and hotkey.rs) checks it all again and has the
// last word; these mirror its rules so a mistake is named next to its field at once.

import type { HotkeyIssue, SettingsIssue, UrlIssue } from "../ipc/types.ts";

export type ServerUrlCheck = { ok: true; url: string } | { ok: false; problem: UrlIssue };

/**
 * Checks a server address and writes it canonically: lowercase host, no trailing slash. It is
 * an address (`http://host:8080`), not a page, so credentials, `?` and `#` are refused.
 */
export function checkServerUrl(input: string): ServerUrlCheck {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return { ok: false, problem: "notHttp" };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, problem: "noHost" };
  }
  if (url.hostname === "") return { ok: false, problem: "noHost" };
  if (url.username !== "" || url.password !== "") return { ok: false, problem: "hasCredentials" };
  if (url.search !== "" || url.hash !== "" || /[?#]/.test(trimmed)) return { ok: false, problem: "hasQueryOrFragment" };
  return { ok: true, url: url.href.replace(/\/+$/, "") };
}

/** The modifiers in the order the settings file writes them. */
const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Super"] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

/** The keys a hotkey may use, by `KeyboardEvent.code`, with how the settings file spells them. */
const NAMED_CODES: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Insert: "Insert",
  Delete: "Delete",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
};

/** Every key a hotkey may use, as the settings file spells it. */
const KNOWN_KEYS = new Set<string>([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split(""),
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
  ...Object.values(NAMED_CODES),
]);

/** The key a `KeyboardEvent.code` stands for in a hotkey, or `null` when it cannot be one. */
export function keyForCode(code: string): string | null {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1] ?? null;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1] ?? null;
  const fn = /^F([0-9]{1,2})$/.exec(code);
  if (fn) {
    const n = Number(fn[1]);
    return n >= 1 && n <= 24 ? `F${n}` : null;
  }
  return Object.hasOwn(NAMED_CODES, code) ? (NAMED_CODES[code] ?? null) : null;
}

export interface KeyEventLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * The hotkey a key press makes, or `null` while only modifiers are held (the recorder waits
 * for the key). It may still lack a real modifier; `checkHotkey` says so.
 */
export function hotkeyFromKeyEvent(event: KeyEventLike): string | null {
  const key = keyForCode(event.code);
  if (key === null) return null;
  const held: Modifier[] = [];
  if (event.ctrlKey) held.push("Ctrl");
  if (event.altKey) held.push("Alt");
  if (event.shiftKey) held.push("Shift");
  if (event.metaKey) held.push("Super");
  return [...held, key].join("+");
}

/** Why a hotkey cannot be used; `null` when it can. */
export function checkHotkey(text: string): HotkeyIssue | null {
  if (text.trim() === "") return "empty";
  const tokens = text.split("+").map((t) => t.trim());
  const key = tokens.pop() ?? "";
  const modifiers = tokens;
  if (!KNOWN_KEYS.has(key)) return "unknownKey";
  const seen = new Set<string>();
  for (const m of modifiers) {
    if (!(MODIFIER_ORDER as readonly string[]).includes(m)) return "unknownKey";
    if (seen.has(m)) return "repeatedModifier";
    seen.add(m);
  }
  // Shift alone only changes what a key types; it is not enough to make a hotkey.
  if (!seen.has("Ctrl") && !seen.has("Alt") && !seen.has("Super")) return "needsModifier";
  return null;
}

/** How a hotkey reads to the Learner: the Windows key is called Win. */
export function displayHotkey(hotkey: string): string {
  return hotkey.replace(/\bSuper\b/g, "Win");
}

/** The two hotkeys, checked together. Returns the problems found, empty when all is well. */
export function checkHotkeys(select: string, repeat: string): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  const a = checkHotkey(select);
  const b = checkHotkey(repeat);
  if (a) issues.push({ field: "selectHotkey", reason: a });
  if (b) issues.push({ field: "repeatHotkey", reason: b });
  if (!a && !b && select.toLowerCase() === repeat.toLowerCase()) issues.push({ field: "sameHotkeys" });
  return issues;
}

/** Whether a token entered is worth testing: something was pasted. */
export function hasTokenText(value: string): boolean {
  return value.trim() !== "";
}

export type UrlProblemOrEmpty = UrlIssue | "empty";

/** The problem with the address field as typed, for display; an empty field is "empty". */
export function serverUrlProblem(input: string): UrlProblemOrEmpty | null {
  if (input.trim() === "") return "empty";
  const check = checkServerUrl(input);
  return check.ok ? null : check.problem;
}
