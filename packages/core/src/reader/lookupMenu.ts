import type { StoryGrammarSpan, StorySentence, StoryToken, WeakSignalRequest } from "@vjt/api-client";
import { DEFAULT_INTERFACE_LANGUAGE, type InterfaceLanguage } from "../i18n/language.ts";
import { translatePlain } from "../i18n/translate.ts";

/**
 * The rules of the web reader's Lookup Menu (issue #14), as pure functions: what
 * the menu offers for a word, what Save targets and which Weak Signal a Lookup
 * reports. The Android reader selects by tapping instead (pin.ts) and shares
 * only the token helpers.
 */

/** Which token a menu, window or pin is about. */
export interface TokenRef {
  sentence: number;
  index: number;
}

export type MenuOptionId = "dictionary" | "phraseDictionary" | "grammar" | "save" | "saveTo";

/** One visible Lookup Menu row, with its enabled and label rules. */
export interface MenuOption {
  id: MenuOptionId;
  label: string;
  enabled: boolean;
  /** Why an option is dimmed or what it points at. */
  hint?: string;
}

/**
 * The menu contents for a token: Dictionary needs a dictionary entry; Grammar
 * appears only for a token a Grammar Span covers, keeping words inside spans
 * reachable; Save and Save to… need something saveable (the entry, or the
 * Span's Grammar Point when the token has no entry of its own) and loaded
 * Item Lists.
 */
export function menuOptions(
  token: StoryToken,
  span: StoryGrammarSpan | null,
  listsReady: boolean,
  defaultListName?: string,
  /**
   * The last lookup for the Dictionary row's entry failed (issue #14 review):
   * that row dims. For a word with no entry of its own in a Phrase, that row
   * opens the Phrase's entry.
   */
  dictionaryFailed = false,
  lang: InterfaceLanguage = DEFAULT_INTERFACE_LANGUAGE,
  /**
   * A Phrase covers the token and no Grammar Span does, so Dictionary opens the
   * Phrase's entry (issue #97) even when the token has no entry of its own. A
   * token with its own entry too gets a second, Phrase Dictionary row.
   */
  phraseLinked = false,
  /** The last lookup for the Phrase's entry failed: the Phrase Dictionary row dims. */
  phraseDictionaryFailed = false,
): MenuOption[] {
  // Dictionary has something to open: the word's entry, or the Phrase's.
  const linked = token.entSeq !== undefined || phraseLinked;
  // A word with its own entry inside a Phrase: its own row, then the Phrase's (issue #97).
  const bothRows = token.entSeq !== undefined && phraseLinked;
  // Save still files the word's own entry, or the Span's Grammar Point.
  const saveable = token.entSeq !== undefined || span !== null;
  const unlinked = translatePlain(lang, "reader.menu.unlinked");
  const failed = translatePlain(lang, "reader.menu.lookupFailed");
  const loading = translatePlain(lang, "reader.menu.listsLoading");
  const target = defaultListName
    ? translatePlain(lang, "reader.menu.saveToTarget", { list: defaultListName })
    : translatePlain(lang, "reader.menu.saveToDefault");
  const options: MenuOption[] = [
    {
      id: "dictionary",
      label: translatePlain(lang, "reader.menu.dictionary"),
      enabled: linked && !dictionaryFailed,
      hint: !linked ? unlinked : dictionaryFailed ? failed : undefined,
    },
  ];
  if (bothRows)
    options.push({
      id: "phraseDictionary",
      label: translatePlain(lang, "reader.menu.phraseDictionary"),
      enabled: !phraseDictionaryFailed,
      hint: phraseDictionaryFailed ? failed : undefined,
    });
  if (span)
    options.push({
      id: "grammar",
      label: translatePlain(lang, "reader.menu.grammar"),
      enabled: true,
      hint: `${span.pattern}: ${span.meaning}`,
    });
  options.push(
    {
      id: "save",
      label: translatePlain(lang, "reader.menu.save"),
      enabled: saveable && listsReady,
      hint: !saveable ? unlinked : !listsReady ? loading : target,
    },
    {
      id: "saveTo",
      label: translatePlain(lang, "reader.menu.saveTo"),
      enabled: saveable && listsReady,
      hint: !saveable ? unlinked : !listsReady ? loading : translatePlain(lang, "reader.menu.saveToOther"),
    },
  );
  return options;
}

/** The item Save targets for a token: its entry, else the Span's Grammar Point. */
export function saveableItem(
  token: StoryToken,
  span: StoryGrammarSpan | null,
): { kind: "vocabulary" | "grammar"; ref: string } | null {
  if (token.entSeq !== undefined) return { kind: "vocabulary", ref: String(token.entSeq) };
  if (span) return { kind: "grammar", ref: span.grammarPointId };
  return null;
}

/**
 * The Weak Signal one Lookup Menu opening reports. A word inside a Grammar Span
 * signals the Grammar Point; otherwise a word with a dictionary entry signals
 * the entry; an unlinked word signals nothing. No Known-only gating on the
 * client: the server keeps only signals about the Learner's Known Items.
 */
export function holdSignal(token: StoryToken, span: StoryGrammarSpan | null): WeakSignalRequest | null {
  if (span) return { itemKind: "grammar", itemRef: span.grammarPointId, reason: "lookup" };
  if (token.entSeq !== undefined) return { itemKind: "vocabulary", itemRef: String(token.entSeq), reason: "lookup" };
  return null;
}

/** The Grammar Span covering this token, if any (codepoint offsets). */
export function coveringSpan(sentence: StorySentence, token: StoryToken): StoryGrammarSpan | null {
  for (const sp of sentence.grammarSpans) {
    if (token.start < sp.end && sp.start < token.end) return sp;
  }
  return null;
}

/** The grammar point a Lookup describes: its Grammar Span, else a particle's hint (issue #98). */
export type GrammarCue = Pick<StoryGrammarSpan, "pattern" | "meaning" | "jlptLevel" | "srsLevel">;

export function grammarCue(token: StoryToken, span: StoryGrammarSpan | null): GrammarCue | null {
  if (span) return span;
  if (token.grammarHint) return token.grammarHint;
  return null;
}
