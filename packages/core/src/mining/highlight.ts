import type { MinedSentenceTarget } from "@vjt/api-client";

/** One run of a Mined Sentence's text: `target` is true where a Target Word's mined spelling stands. */
export interface HighlightPart {
  text: string;
  target: boolean;
}

/**
 * The sentence cut into runs, with every occurrence of every Target Word's
 * mined spelling marked (GLOSSARY: Target Word). Matching is by the spelling
 * as it stands in the sentence, the way the Learner picked it; the server owns
 * which words are Target Words, so nothing here looks anything up. Overlapping
 * or touching occurrences (two Target Words that share characters) merge into
 * one run, and a spelling that no longer occurs in the text (it was edited)
 * marks nothing. The runs always join back to `text`.
 */
export function highlightTargets(text: string, targets: readonly Pick<MinedSentenceTarget, "spelling">[]): HighlightPart[] {
  const ranges: Array<[number, number]> = [];
  for (const spelling of new Set(targets.map((t) => t.spelling))) {
    if (spelling === "") continue;
    for (let at = text.indexOf(spelling); at !== -1; at = text.indexOf(spelling, at + 1)) {
      ranges.push([at, at + spelling.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }

  const parts: HighlightPart[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) parts.push({ text: text.slice(cursor, start), target: false });
    parts.push({ text: text.slice(start, end), target: true });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), target: false });
  return parts;
}
