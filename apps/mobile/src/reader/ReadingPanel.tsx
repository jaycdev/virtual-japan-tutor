import type { Story } from "@vjt/api-client";
import {
  countGlosses,
  firstGlosses,
  grammarCue,
  pinGrammarSpan,
  pinLookupKey,
  shortPartOfSpeechLabel,
  type EntryLookup,
  type GrammarCue,
  type Pin,
  type ReadingSettingsView,
  useT,
} from "@vjt/core";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useStoryTextSize } from "../storysize/index.tsx";
import { Labeled, T, TableText } from "../components/Text.tsx";
import { JlptBadge, SrsLevelText } from "./parts.tsx";
import { PitchGraph } from "./PitchGraph.tsx";
import { Icon, type IconName } from "../components/ui/icon";
import { TokenWords } from "./StoryText.tsx";

/**
 * The Reading Panel (issues #14, #45): ONE fixed box above the story that
 * never moves as the story scrolls and never resizes as lookups come and go.
 * Both of its edges come from the saved Story text size — it is as wide as the
 * 40-character column below it and seven lines of that size tall — and it
 * scales with the size, never with content. Whatever is inside rides in one
 * scroll container, so a sentence or a gloss list longer than the box is
 * scrolled, not clipped. Inside the box:
 *
 *   sentence-mode (no pin): the selected sentence (with furigana) and its
 *     Sentence Translation;
 *   lookup-mode (a word pinned): the Lookup row for that unit (testID
 *     `panel-lookup`), and below the scroll container, always in view, a row of
 *     buttons where the Sentence Translation was.
 *
 * The Sentence Translation starts hidden (a saved reading setting): Android
 * has no CSS filter, so the row renders its text invisible instead. Either way it is
 * one tap to reveal: the tap saves the preference and reports the sentence's
 * Focus Set items as Weak Signals.
 */

/** The panel is 7 story-text lines tall (plan 4.1). */
export const PANEL_LINES = 7;

/** The pinned row's buttons; null is a button that cannot act now. */
export interface PinActions {
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onDictionary: (() => void) | null;
  /** Absent when the pin has no Grammar Span, and so no Grammar button. */
  onGrammar?: () => void;
  onSave: (() => void) | null;
  onClose: () => void;
}

export function ReadingPanel({
  story,
  selected,
  pin,
  actions,
  reading,
  lookup,
  onRetryLookup,
  onUnblur,
  onReplay,
}: {
  story: Story;
  selected: number | null;
  pin: Pin | null;
  actions: PinActions;
  reading: ReadingSettingsView;
  lookup: EntryLookup;
  onRetryLookup: () => void;
  /** Reports Weak Signals when a blurred Sentence Translation is revealed. */
  onUnblur: (sentenceIdx: number) => void;
  /** Read Aloud (#143): play the selected sentence again. Absent when there is no speech provider. */
  onReplay?: () => void;
}) {
  const { fontSizePx, lineHeightPx, columnWidthPx } = useStoryTextSize();
  const { tp } = useT();
  const blur = reading.state.status === "ready" ? reading.state.settings.blurTranslation : true;
  const sen = selected !== null ? story.sentences[selected] : null;
  const [blurError, setBlurError] = useState<string | null>(null);

  // A failed save leaves the stored preference — and the screen — as they
  // were; what changes is the message that says the click did not stick, and
  // the Retry that sends the same save again (review on #45). A *successful*
  // reveal is a Weak Signal for the sentence's Focus Set items (issue #12):
  // the Learner reached for the answer.
  const toggleBlur = async () => {
    // Any attempt retires the previous failure, whether it comes from the row
    // or from Retry: the message never outlives the save it was about.
    setBlurError(null);
    const revealing = blur;
    const res = await reading.setBlurTranslation(!blur);
    setBlurError(res.ok ? null : res.message);
    if (res.ok && revealing && selected !== null) onUnblur(selected);
  };

  return (
    <View
      testID="reading-panel"
      accessibilityLabel={tp("reader.panelAria")}
      className="bg-card border-border"
      // Both edges are the saved Story text size talking: as wide as the
      // 40-character column it sits above, and PANEL_LINES lines of that size
      // tall. Neither depends on what is showing, so the story below the panel
      // never shifts as lookups come and go (review on #45).
      style={[styles.panel, { height: PANEL_LINES * fontSizePx, width: columnWidthPx }]}
    >
      {/* Everything inside rides in one scroll container: a long sentence or a
          long list of glosses is reached by scrolling, never cut off in
          silence. */}
      <ScrollView testID="panel-scroll" style={styles.body}>
        {pin ? (
          <View accessibilityLabel={tp("mobile.readerLookupRowAria")} style={styles.wordMode}>
            {/* Fixed label, outside the conditional content: it keeps its slot
                so the box never shifts as lookups come and go. */}
            <T
              k="reader.wordMeaning"
              className="text-caption text-muted-foreground"
              style={styles.lookupLabel}
            />
            <LookupRow story={story} pin={pin} lookup={lookup} onRetry={onRetryLookup} />
          </View>
        ) : (
          <View style={styles.sentenceMode}>
            {sen ? (
              // The selected sentence at the same size the story is set to, so
              // the panel reads as the same text, quoted.
              <Text
                className="text-foreground"
                style={{
                  fontSize: fontSizePx,
                  lineHeight: lineHeightPx,
                  padding: 8,
                  paddingBottom: 4,
                }}
              >
                {sen.tokens.map((tok, j) => (
                  <TokenWords key={j} token={tok} />
                ))}
              </Text>
            ) : (
              <T
                k="mobile.readerPanelHint"
                className="text-small text-muted-foreground"
                style={styles.hint}
              />
            )}
          </View>
        )}
        {reading.state.status === "error" ? (
          <T
            k="mobile.readerSettingsUnavailable"
            params={{ message: reading.state.message }}
            className="text-small text-muted-foreground"
            style={styles.note}
          />
        ) : null}

        {/* While a word is pinned the button row below takes this line's place. */}
        {sen && !pin ? (
          <View style={styles.translationLine}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tp("reader.sentenceTranslationAria")}
              accessibilityHint={blur ? tp("mobile.readerTapToShowTranslation") : tp("mobile.readerTapToHideTranslation")}
              onPress={() => void toggleBlur()}
              // The blur is the row's own inline style: Android has no filter
              // support, so the hidden translation is made transparent.
              style={blur ? [styles.translationRow, { opacity: 0 }] : styles.translationRow}
            >
              <Text className="text-small text-muted-foreground" style={styles.translation}>
                {sen.en}
              </Text>
            </Pressable>
            {onReplay ? (
              // Read Aloud (#143): replays this sentence; never touches the blur.
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tp("readAloud.replaySentence")}
                onPress={onReplay}
                style={styles.replay}
              >
                <Icon name="volume-2" size="md" className="text-muted-foreground" />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {sen && blur && !pin ? (
          <T
            testID="translation-hidden-note"
            k="mobile.readerHiddenTapToShow"
            className="text-caption text-muted-foreground"
            style={styles.blurNote}
          />
        ) : null}
        {blurError && !pin ? (
          // The message says the reveal did not stick; the button beside it is
          // the explicit way to send that same save again, so the Learner
          // does not have to work out that tapping the blurred row again is
          // what a retry means.
          <View style={styles.errorRow}>
            <T
              k="reader.blurSaveFailed"
              params={{ message: blurError }}
              className="text-small text-destructive"
              style={styles.errorText}
              accessibilityRole="alert"
            />
            <Pressable
              testID="blur-retry"
              accessibilityRole="button"
              accessibilityLabel={tp("mobile.readerBlurRetryAria")}
              onPress={() => void toggleBlur()}
              className="border-border"
              style={styles.retry}
            >
              <T k="common.retry" className="text-small text-foreground" />
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
      {/* Outside the scroll container: a long Lookup never pushes the buttons out of reach. */}
      {pin ? (
        <View style={styles.actions} className="border-t border-border">
          <PinButton icon="chevron-left" label={tp("mobile.readerPrevWordAria")} onPress={actions.onPrev} />
          <PinButton icon="chevron-right" label={tp("mobile.readerNextWordAria")} onPress={actions.onNext} />
          <PinButton icon="book-open" label={tp("reader.menu.dictionary")} onPress={actions.onDictionary} />
          {actions.onGrammar ? (
            <PinButton icon="puzzle" label={tp("reader.menu.grammar")} onPress={actions.onGrammar} />
          ) : null}
          <PinButton icon="bookmark" label={tp("reader.menu.save")} onPress={actions.onSave} />
          <PinButton icon="close" label={tp("mobile.readerUnpinAria")} onPress={actions.onClose} />
        </View>
      ) : null}
    </View>
  );
}

function PinButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: (() => void) | null }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: onPress === null }}
      disabled={onPress === null}
      onPress={onPress ?? undefined}
      className="rounded-md active:bg-muted"
      style={[styles.action, onPress === null && styles.actionDisabled]}
    >
      <Icon name={icon} size="md" className="text-foreground" />
    </Pressable>
  );
}

/**
 * The Lookup row (testID `panel-lookup`). A word or Phrase: its text, reading,
 * glosses, and on the right the pitch graph with its caption then the JLPT
 * badge, from the cached entry the pin loaded, so repeat lookups are instant; a
 * loading line until it lands, and Retry when it failed. A Grammar Span, or a
 * particle with only a hint, shows the pattern and meaning straight from the
 * story payload — no request needed.
 */
function LookupRow({
  story,
  pin,
  lookup,
  onRetry,
}: {
  story: Story;
  pin: Pin;
  lookup: EntryLookup;
  onRetry: () => void;
}) {
  const { t, tp } = useT();
  const sen = story.sentences[pin.sentence];
  const token = sen?.tokens[pin.index];
  if (!sen || !token) return null;
  const key = pinLookupKey(sen, pin);
  if (!key) {
    const cue = grammarCue(token, pin.kind === "grammar" ? pinGrammarSpan(sen, pin) : null);
    return cue ? <GrammarGloss cue={cue} /> : null;
  }
  const entry = lookup.peek(key.entSeq, key.surface, key.reading);
  if (!entry) {
    return (
      <View testID="panel-lookup" style={styles.lookupContent}>
        {lookup.failed(key.entSeq, key.surface, key.reading) ? (
          <>
            <T k="mobile.readerLookupFailed" className="text-small text-destructive" accessibilityRole="alert" />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tp("common.retry")}
              onPress={onRetry}
              className="border-border"
              style={styles.retry}
            >
              <Labeled>
                <T k="common.retry" className="text-small text-foreground" />
              </Labeled>
            </Pressable>
          </>
        ) : (
          <T k="mobile.readerLookupLoading" className="text-small text-muted-foreground" />
        )}
      </View>
    );
  }
  const glosses = firstGlosses(entry, 2);
  const more = countGlosses(entry) > glosses.length;
  const partOfSpeech = shortPartOfSpeechLabel(entry.senses, t);
  return (
    <View testID="panel-lookup" style={styles.lookupContent}>
      <Text className="text-body text-pitch" style={styles.lookupWord}>
        {key.surface}
      </Text>
      {key.reading && key.reading !== key.surface ? (
        <Text className="text-body text-focus">
          {key.reading}
        </Text>
      ) : null}
      {partOfSpeech ? (
        <TableText className="text-caption text-muted-foreground" segments={partOfSpeech} testID="panel-part-of-speech" />
      ) : null}
      {glosses.map((gloss, i) => (
        <Text key={i} className="text-small text-foreground">
          {gloss}
          {more && i === glosses.length - 1 ? "…" : ""}
        </Text>
      ))}
      <View style={styles.lookupRight}>
        {entry?.pitch ? <PitchGraph pitch={entry.pitch} withCaption /> : null}
        {entry?.srsLevel != null ? <SrsLevelText level={entry.srsLevel} /> : null}
        {entry?.jlptLevel ? <JlptBadge level={entry.jlptLevel} /> : null}
      </View>
    </View>
  );
}

function GrammarGloss({ cue }: { cue: GrammarCue }) {
  return (
    <View testID="panel-lookup" style={styles.lookupContent}>
      <Text className="text-body text-pitch" style={styles.lookupWord}>
        {cue.pattern}
      </Text>
      <Text className="text-small text-foreground">
        {cue.meaning}
      </Text>
      <View style={styles.lookupRight}>
        {cue.srsLevel != null ? <SrsLevelText level={cue.srsLevel} /> : null}
        {cue.jlptLevel ? <JlptBadge level={cue.jlptLevel} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    // The inline style sets the size from the saved Story text size: 40
    // characters wide (the column below) and PANEL_LINES lines tall. One fixed
    // box for both modes, so lookups and long sentences can never resize it
    // and the story under it never shifts.
    alignSelf: "center",
    maxWidth: "100%",
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 12,
    flexDirection: "column",
  },
  // The one scroll container inside the fixed box.
  body: { flex: 1 },
  wordMode: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  sentenceMode: { paddingHorizontal: 4, paddingTop: 8 },
  hint: { padding: 8 },
  note: { paddingHorizontal: 12, paddingBottom: 6 },
  errorRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingBottom: 8 },
  errorText: { flex: 1, flexShrink: 1 },
  retry: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  // Six 44dp buttons, 264dp, fit the narrowest phone's panel on one line.
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 44, paddingHorizontal: 4 },
  action: { height: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  actionDisabled: { opacity: 0.4 },
  translationLine: { flexDirection: "row", alignItems: "center" },
  translationRow: { flex: 1, paddingVertical: 6, paddingHorizontal: 12 },
  replay: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  translation: { fontStyle: "italic" },
  blurNote: { paddingHorizontal: 12, paddingBottom: 8 },
  lookupLabel: { fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  lookupWord: { fontWeight: "600" },
  lookupContent: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  lookupRight: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 8 },
});
