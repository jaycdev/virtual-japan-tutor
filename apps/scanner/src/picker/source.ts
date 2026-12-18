// The Source of a Mined Sentence (GLOSSARY: Source): it defaults to the captured window's title,
// and a Source the Learner changed is remembered for that program (its process name) in the
// Scanner's settings, to be the default the next time a capture comes from the same program.
// Pure, so the rules are tested without a window; the memory itself is Rust's (settings.rs).

import { MAX_SOURCE_LENGTH } from "@vjt/core";
import type { MinedSource } from "@vjt/api-client";

import type { WindowMeta } from "../ipc/types.ts";

/**
 * What a program is remembered by: its process name in lowercase, as settings.rs keys it.
 * Empty when there is no name to remember it by.
 */
export function programKey(process: string): string {
  return process.trim().toLowerCase();
}

/** The window's title as a Source: trimmed and cut to what the server keeps. Empty without one. */
export function windowTitle(window: WindowMeta | null): string {
  if (!window) return "";
  return Array.from(window.title.trim()).slice(0, MAX_SOURCE_LENGTH).join("").trim();
}

export interface DefaultSource {
  value: string;
  /** Whether it is a Source the Learner chose before, not the window's title. */
  remembered: boolean;
}

/** The Source a capture starts with. */
export function defaultSource(window: WindowMeta | null, remembered: Readonly<Record<string, string>>): DefaultSource {
  if (window) {
    const key = programKey(window.process);
    if (key !== "" && Object.hasOwn(remembered, key)) return { value: remembered[key]!, remembered: true };
  }
  return { value: windowTitle(window), remembered: false };
}

/** What a successful save does to the memory of Sources. */
export type SourceMemoryChange =
  | { kind: "none" }
  | { kind: "remember"; program: string; source: string }
  | { kind: "forget"; program: string };

/**
 * The change to the memory once a sentence is saved with `source`: a Source that differs from
 * the default is remembered for the program; going back to the window's title forgets what was
 * remembered (a title is not remembered, as it changes with the scene); keeping the default
 * changes nothing.
 */
export function sourceMemoryChange(
  window: WindowMeta | null,
  remembered: Readonly<Record<string, string>>,
  source: string,
): SourceMemoryChange {
  if (!window || programKey(window.process) === "") return { kind: "none" };
  const chosen = source.trim();
  const current = defaultSource(window, remembered);
  if (chosen === current.value) return { kind: "none" };
  if (current.remembered && chosen === windowTitle(window)) return { kind: "forget", program: window.process };
  return { kind: "remember", program: window.process, source: chosen };
}

/** The Sources the Learner already uses, each once and in the server's order, for the Source box. */
export function sourceSuggestions(sources: readonly MinedSource[]): string[] {
  const seen = new Set<string>();
  for (const { source } of sources) if (source !== "") seen.add(source);
  return [...seen];
}
