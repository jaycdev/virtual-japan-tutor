import type { StorySentence, StoryToken } from "@vjt/api-client";
import {
  furiganaLinePx,
  furiganaPxFor,
  isPunctuation,
  lineBreakGroups,
  sentenceSegments,
  sentencePhraseMarks,
  showsFurigana,
  tokenMarks,
  useT,
  withPhraseMark,
  type SentenceSegment,
  type TokenMarks,
} from "@vjt/core";
import { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useStoryTextSize } from "../storysize/index.tsx";
import type { MeasurableNode } from "./measure.ts";

/**
 * The story body (issues #14, #45): centred serif text in a column 40
 * characters wide, sized by the saved Story text size. The marks themselves are
 * decided in @vjt/core (tokenMarks, issue #77) and only mapped to classes here:
 *   Known Item          → no mark at all
 *   lookup-marked word  → its own underline element (class `border-lookup-mark`):
 *                         a View border, which paints on Android
 *   Grammar Span        → a rounded highlighter background, stronger for Focus Spans
 *   selected sentence   → the whole paragraph's selected-sentence background
 *   pinned word(s)      → a primary block behind the word, over the highlighter
 *
 * Layout is a token column (issue #45 review, blocker 2): each token is its own
 * View — a flex row of columns wraps per sentence — with a fixed-height reading
 * slot above the word. The slot is always reserved, so words on one line share
 * a baseline whether or not the token carries furigana. (The web reader uses
 * `<ruby>` instead; the decisions are the same.)
 *
 * A tap on a word pins it and a tap anywhere else in the paragraph, punctuation
 * included (a token of its own or a gap), selects its sentence. Both use Pressable, so selection happens on
 * lift and a swipe the ScrollView takes over selects nothing.
 */

/** What the reader wires to one token; the same object for the life of the Story. */
export interface TokenHandlers {
  onPress: () => void;
  /** Keeps the node so the reader can measure it and scroll it into view. */
  ref: (node: MeasurableNode | null) => void;
}

/** The classes for the token's marks, from the shared classification. */
function markClasses(marks: TokenMarks, pinned: boolean): string[] {
  const classes: string[] = [];
  // The highlighter swipe is rounded (review on #45): a square block of
  // colour around a word reads as a table cell, not a mark.
  // The pin replaces it: two backgrounds on one word would leave the winner to chance.
  if (pinned) classes.push("bg-primary rounded-sm");
  else if (marks.grammar === "grammarFocus") classes.push("bg-grammar-focus rounded-sm");
  else if (marks.grammar === "grammar") classes.push("bg-grammar rounded-sm");
  if (marks.underline !== "none") classes.push("border-lookup-mark");
  return classes;
}

interface StoryTokenProps {
  token: StoryToken;
  sentenceIndex: number;
  index: number;
  marks: TokenMarks;
  /** Covered by the pin. */
  pinned: boolean;
  handlers: TokenHandlers;
  /** Set for a punctuation token: it selects its sentence, and is named as the gaps are. */
  sentence?: { label: string; onPress: () => void };
  /** The saved Story text size (the word's font size; the reading is half). */
  fontSizePx: number;
  /** The line height matching that size (mirrors the CSS token, not a magic 1.4). */
  lineHeightPx: number;
}

/**
 * The slot above a word: its reading, or an empty View of the same height, so
 * every word on a line shares its baseline. The reading's line height is the
 * slot's height; text-furigana is only its colour, so the size is inline.
 */
function ReadingSlot({ token, fontSizePx, testID }: { token: StoryToken; fontSizePx: number; testID: string }) {
  const { size } = useStoryTextSize();
  const furiganaPx = furiganaPxFor(fontSizePx);
  const slotPx = furiganaLinePx(furiganaPx);
  return showsFurigana(token) ? (
    <Text
      key={"ruby-" + size}
      testID={testID}
      className="text-furigana text-center"
      style={{ fontSize: furiganaPx, lineHeight: slotPx }}
    >
      {token.reading}
    </Text>
  ) : (
    <View style={{ height: slotPx }} />
  );
}

/**
 * One token: a column button — the reserved reading slot, the word, and (when
 * lookup-marked) its own underline element. It carries the `token-{sentence}-{index}`
 * / `furigana-{sentence}-{index}` test handles.
 */
function StoryToken({
  token,
  sentenceIndex,
  index,
  marks,
  pinned,
  handlers,
  sentence,
  fontSizePx,
  lineHeightPx,
}: StoryTokenProps) {
  const classes = markClasses(marks, pinned);
  // The highlighter marks belong to the WORD (the reading above stays clear of
  // them); the lookup underline is its own element at the column's bottom —
  // a View border paints on Android, where nested-Text borders do not.
  const wordClasses = classes.filter((c) => c !== "border-lookup-mark");
  const ruby = showsFurigana(token);
  const underlined = marks.underline !== "none";
  // An opaque mark behind the word hides the pressed tint, so dim the word too.
  const opaque = pinned || marks.grammar !== "none";

  return (
    <Pressable
      ref={(node) => handlers.ref(node as unknown as MeasurableNode | null)}
      testID={`token-${sentenceIndex}-${index}`}
      accessibilityRole="button"
      accessibilityLabel={sentence?.label ?? `${token.surface}${ruby ? ` (${token.reading})` : ""}`}
      accessibilityState={{ selected: pinned }}
      // The same state as the web-style prop, which react-native-web reads.
      aria-selected={pinned}
      onPress={sentence?.onPress ?? handlers.onPress}
      // The light tint under the finger.
      className={opaque ? "rounded-sm active:bg-muted active:opacity-80" : "rounded-sm active:bg-muted"}
    >
      <ReadingSlot token={token} fontSizePx={fontSizePx} testID={`furigana-${sentenceIndex}-${index}`} />
      <Text
        // Fiber-visible marks (see the test suite's fiberClassTokens helper)
        // read the element's props; RN's Text can retain its first-pass props
        // across a class-only update, so the marked span is keyed by its marks
        // and gets a fresh fiber when the marks change.
        key={"m-" + wordClasses.join("-")}
        // The colour class is not decoration: native Text takes no colour from the
        // View around it, and without a colour class Android paints the default
        // black — invisible on the dark palette. Every word carries exactly one,
        // marked or not.
        className={[pinned ? "text-primary-foreground" : "text-foreground", ...wordClasses].join(" ")}
        style={{ fontSize: fontSizePx, lineHeight: lineHeightPx, textAlign: "center" }}
      >
        {token.surface}
      </Text>
      {underlined ? (
        <View
          key={"mark-" + sentenceIndex + "-" + index}
          className="border-lookup-mark"
          style={styles.lookupUnderline}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * A sentence as the Reading Panel quotes it: the story's token columns in a
 * left-aligned wrapping row, without marks or taps. To a screen reader it is
 * one element reading the plain sentence.
 */
export function SentenceWords({ sentence }: { sentence: StorySentence }) {
  const { fontSizePx, lineHeightPx } = useStoryTextSize();
  const textStyle = { fontSize: fontSizePx, lineHeight: lineHeightPx, textAlign: "center" } as const;
  // The row carries the name, so its children stay out of the accessibility tree.
  const hidden = { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" } as const;
  const draw = (segment: SentenceSegment) =>
    segment.kind === "gap" ? (
      <Text key={segment.key} className="text-foreground" style={textStyle} {...hidden}>
        {segment.text}
      </Text>
    ) : (
      <View key={segment.index} {...hidden}>
        <ReadingSlot token={segment.token} fontSizePx={fontSizePx} testID={`panel-furigana-${segment.index}`} />
        <Text className="text-foreground" style={textStyle}>
          {segment.token.surface}
        </Text>
      </View>
    );
  return (
    <View
      testID="panel-sentence"
      accessible
      accessibilityRole="text"
      accessibilityLabel={sentence.ja}
      style={styles.sentence}
    >
      {/* The row wraps between groups only, so 。 never starts a line (lineBreakGroups). */}
      {lineBreakGroups(sentenceSegments(sentence)).map((group) => {
        const [first] = group;
        return group.length === 1 ? (
          draw(first!)
        ) : (
          <View key={first!.kind === "gap" ? first!.key : first!.index} style={styles.unbroken} {...hidden}>
            {group.map(draw)}
          </View>
        );
      })}
    </View>
  );
}

/**
 * One paragraph of the story: a flex row of token columns that wraps per
 * sentence, centred line by line. Memoised (issue #14 review, minor 6): the
 * reader keeps `handlers` and `onSelect` stable and passes the marks as plain
 * values, so header notes, panel updates and answer feedback re-render only the
 * paragraphs whose selection or pin actually changed.
 */
export const StoryParagraph = memo(function StoryParagraph({
  sentence,
  sentenceIndex,
  selected,
  pinFirst,
  pinLast,
  handlers,
  onSelect,
  fontSizePx,
  lineHeightPx,
}: {
  sentence: StorySentence;
  sentenceIndex: number;
  /** This is the selected sentence. */
  selected: boolean;
  /** The inclusive token range the pin covers here; -1 when it covers none. */
  pinFirst: number;
  pinLast: number;
  /** One stable function; the per-token objects are cached by the reader. */
  handlers: (sentenceIndex: number, index: number) => TokenHandlers;
  /** Stable selector: the paragraph or its punctuation was tapped. */
  onSelect: (sentenceIndex: number) => void;
  /** The saved Story text size (the column's font). */
  fontSizePx: number;
  /** The line height matching that size (see the storysize store). */
  lineHeightPx: number;
}) {
  const { tp } = useT();
  // The phrase marks of every token, worked out once for this sentence (issue #97).
  const phraseMarks = useMemo(() => sentencePhraseMarks(sentence), [sentence]);
  // Centred line-by-line via the flex container itself (issue #45): each
  // wrapped line of token columns sits in the middle of the 40-character box.
  // `alignItems: "flex-end"` keeps bare punctuation spans on the word baseline
  // next to columns, whose words sit at the bottom of their reading slots.
  return (
    <Pressable
      testID={`paragraph-${sentenceIndex}`}
      // An accessible Pressable would swallow the words for TalkBack on Android.
      accessible={false}
      onPress={() => onSelect(sentenceIndex)}
      className={selected ? "rounded-lg bg-selected-sentence" : "rounded-lg"}
      style={styles.paragraph}
    >
      {sentenceSegments(sentence).map((segment) =>
        segment.kind === "gap" ? (
          // Punctuation the tokeniser left out selects the sentence, and is how
          // a screen reader reaches it. It needs its own colour for the same
          // reason the words do (see StoryToken).
          <Pressable
            key={segment.key}
            accessibilityRole="button"
            accessibilityLabel={tp("reader.sentenceAria", { n: sentenceIndex + 1 })}
            onPress={() => onSelect(sentenceIndex)}
            className="rounded-sm active:bg-muted"
          >
            <Text className="text-foreground">{segment.text}</Text>
          </Pressable>
        ) : (
          <StoryToken
            key={segment.index}
            token={segment.token}
            sentenceIndex={sentenceIndex}
            index={segment.index}
            marks={withPhraseMark(tokenMarks(segment.token, sentence.grammarSpans), phraseMarks[segment.index]!)}
            pinned={segment.index >= pinFirst && segment.index <= pinLast}
            handlers={handlers(sentenceIndex, segment.index)}
            sentence={
              isPunctuation(segment.token)
                ? { label: tp("reader.sentenceAria", { n: sentenceIndex + 1 }), onPress: () => onSelect(sentenceIndex) }
                : undefined
            }
            fontSizePx={fontSizePx}
            lineHeightPx={lineHeightPx}
          />
        ),
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  paragraph: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "flex-end",
    paddingVertical: 4,
  },
  sentence: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    padding: 8,
    paddingBottom: 4,
  },
  unbroken: { flexDirection: "row", alignItems: "flex-end" },
  lookupUnderline: {
    // The lookup mark is its own element spanning the column, not a text
    // decoration: View borders paint reliably on Android.
    alignSelf: "stretch",
    borderBottomWidth: 1,
    borderStyle: "dotted",
  },
});
