import type { ApiClient, ItemListAddRequest, Story, WeakSignalRequest } from "@vjt/api-client";
import {
  PIN_SIGNAL_MS,
  pinGrammarSpan,
  pinItem,
  pinLookupKey,
  pinnedTokens,
  pinSignal,
  stepPin,
  storyCardMetaRuby,
  storyMetaEn,
  tapPin,
  useEntryLookup,
  useItemLists,
  useReadAloud,
  useReadingSettings,
  useT,
  type EntryRef,
  type Pin,
  type ReadAloudPlayer,
  type StoryView,
  type TokenRef,
} from "@vjt/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";

import { secureKeyValueStore } from "../keyValueStore.ts";
import { useHardwareBack } from "../useHardwareBack.ts";
import { Labeled, T, TableText } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { useStoryTextSize } from "../storysize/index.tsx";
import { createExpoAudioPlayer } from "./audioPlayer.ts";
import type { MeasurableNode, Rect } from "./measure.ts";
import { RatingButtons } from "./parts.tsx";
import { ReadAloudBar } from "./ReadAloudBar.tsx";
import { ReadingPanel, type PinActions } from "./ReadingPanel.tsx";
import { StoryParagraph, type TokenHandlers } from "./StoryText.tsx";
import { SaveToSheet } from "./SaveToSheet.tsx";
import { DictionaryWindow, GrammarWindow } from "./Windows.tsx";

/**
 * The mobile Story reader (issues #14, #45): a fixed Reading Panel sits above
 * the story, which scrolls under it. The story itself is a centred serif
 * column 40 characters wide at the saved Story text size. Tapping a word pins
 * it (@vjt/core pin.ts): the panel keeps its Lookup, with a row of buttons to
 * step to the neighbouring word, open Dictionary or Grammar, and Save. Tapping
 * punctuation, or a word with nothing to show, selects just the sentence. The
 * selected sentence is highlighted and follows Read Aloud. Selection happens on
 * lift, so a swipe that scrolls the story selects nothing.
 *
 * A Lookup counts as a Weak Signal once the unit has stayed pinned for
 * PIN_SIGNAL_MS, or as soon as its Dictionary or Grammar window opens.
 *
 * The footer bar carries the per-Story actions (#45 moved them out of the
 * header): mark read/unmark, the rating thumbs, "Practice this Story" (the
 * host's practice queue), and Previous/Next story. Prev/Next walk the
 * Library page the Learner is already on, newest-first, WITHOUT a fetch: the
 * adjacent Story bodies ride in `view.library.page.items`.
 *
 * Android Back unwinds one layer at a time: sheet, then window, then back out
 * to whichever view opened the Story (Today's Story or the Library). It never
 * unpins.
 */

/** How close to the story area's edges a stepped-to word may sit before the story scrolls. */
const SCROLL_MARGIN = 24;
/** Room under the story so its last lines can scroll clear of the Save bar. */
const SAVE_BAR_SPACE = 80;
/** How long the Save bar stays up: long enough to reach "Change list". */
const SAVE_NOTE_MS = 8000;

/** A save the Learner can still move: the item, and the list it is in. */
interface SavedItem {
  item: ItemListAddRequest;
  listId: string;
}

interface SaveNote {
  /** A table entry (+params), so the note follows the Interface Language (issue #125). */
  message: EntryRef;
  /** Present when the bar offers "Change list". */
  saved?: SavedItem;
}

export function StoryReader({
  client,
  view,
  story: openStory,
  onBack,
  onPractice,
  measure: measureProp,
  active = true,
  createPlayer = createExpoAudioPlayer,
}: {
  client: ApiClient;
  view: StoryView;
  story: Story;
  onBack: () => void;
  /** Queues the open Story for speaking practice (the route host owns the queue). */
  onPractice?: (storyId: string) => void;
  /** Overrides measuring for scroll-into-view (jsdom reports no geometry — tests inject rects). */
  measure?: (testID: string, node: MeasurableNode | null) => Rect | null;
  /** False while the reader's screen is not focused (the route passes `useIsFocused()`): Read Aloud stops. */
  active?: boolean;
  /** Overrides the Read Aloud audio player (tests inject a fake; the app plays through expo-audio). */
  createPlayer?: () => ReadAloudPlayer;
}) {
  const jp = useJapaneseFont();
  const reading = useReadingSettings(client);
  const lists = useItemLists(client);
  const lookup = useEntryLookup(client);
  const { fontSizePx, lineHeightPx, columnWidthPx } = useStoryTextSize();
  const { language, tp } = useT();

  const [selected, setSelected] = useState<number | null>(null);
  const [pin, setPin] = useState<Pin | null>(null);
  // The title's English translation reveals transiently in the header too
  // (issue #34 parity): never saved, never a Weak Signal.
  const [titleEnRevealed, setTitleEnRevealed] = useState(false);
  // Prev/Next story walks the loaded Library page in place (#45): the shown
  // Story is a local override until the route/view opens one for real.
  const [navStory, setNavStory] = useState<Story | null>(null);
  const story = navStory ?? openStory;
  // Read Aloud (issue #143): it moves the selection while the Story plays, and
  // never touches Weak Signals or the blur. A pin does not outlive its sentence.
  const selectFromReadAloud = useCallback((index: number | null) => {
    setSelected(index);
    setPin((current) => (current && current.sentence !== index ? null : current));
  }, []);
  const readAloud = useReadAloud({
    client,
    story: { id: story.id, title: story.title, sentenceCount: story.sentences.length },
    selected,
    setSelected: selectFromReadAloud,
    createPlayer,
    storage: secureKeyValueStore,
  });
  const { stop: stopReadAloud } = readAloud;
  // Nothing plays while the reader is not in the foreground (no background
  // audio in v1): the app going to the background, or another screen on top.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") stopReadAloud();
    });
    return () => sub.remove();
  }, [stopReadAloud]);
  useEffect(() => {
    if (!active) stopReadAloud();
  }, [active, stopReadAloud]);

  // The window opened from the panel: its own copy of the pin, so Read Aloud
  // moving on does not close it.
  const [windowPin, setWindowPin] = useState<Pin | null>(null);
  // The save the "Change list" sheet is moving: remembered from the Save, not
  // from whatever is pinned by then.
  const [moving, setMoving] = useState<SavedItem | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const saveBusyRef = useRef(false);
  // The sheet's failure is a table entry, like the save note (issue #125).
  const [sheetError, setSheetError] = useState<EntryRef | null>(null);
  const [saveNote, setSaveNote] = useState<SaveNote | null>(null);

  // The save note fades on its own; clearing the timer on change/unmount
  // keeps a stale note from wiping a fresh one (issue #14 review, minor 9).
  useEffect(() => {
    if (!saveNote) return;
    const fade = setTimeout(() => setSaveNote(null), SAVE_NOTE_MS);
    return () => clearTimeout(fade);
  }, [saveNote]);

  // Weak Signals: each (item, reason) once per opened Story; the server keeps
  // only the Learner's Known Items and drops the rest, so this is
  // fire-and-forget and never blocks the reader.
  const signaled = useRef<Set<string>>(new Set());
  const { reportWeakSignals } = lists;
  const reportSignals = useCallback(
    (signals: WeakSignalRequest[]) => {
      const fresh = signals.filter((s) => {
        const key = `${s.itemKind}|${s.itemRef}|${s.reason}`;
        if (signaled.current.has(key)) return false;
        signaled.current.add(key);
        return true;
      });
      if (fresh.length > 0) void reportWeakSignals(fresh);
    },
    [reportWeakSignals],
  );

  // A unit that stays pinned was looked up; re-pinning first cancels it.
  useEffect(() => {
    const sen = pin ? story.sentences[pin.sentence] : undefined;
    const signal = pin && sen ? pinSignal(sen, pin) : null;
    if (!signal) return;
    const timer = setTimeout(() => reportSignals([signal]), PIN_SIGNAL_MS);
    return () => clearTimeout(timer);
  }, [pin, story, reportSignals]);

  // Unblurring a Sentence Translation signals the sentence's Focus Set
  // items — the Learner reached for the answer (issue #12).
  const onUnblur = (sentenceIdx: number) => {
    const sen = story.sentences[sentenceIdx];
    if (!sen) return;
    const inSentence = new Set(sen.tokens.flatMap((t) => (t.entSeq === undefined ? [] : [t.entSeq])));
    const signals: WeakSignalRequest[] = [];
    for (const v of story.vocabItems ?? []) {
      if (v.isFocus && v.entSeq !== undefined && inSentence.has(v.entSeq)) {
        signals.push({ itemKind: "vocabulary", itemRef: String(v.entSeq), reason: "translation_unblur" });
      }
    }
    for (const sp of sen.grammarSpans) {
      if (sp.isFocus) signals.push({ itemKind: "grammar", itemRef: sp.grammarPointId, reason: "translation_unblur" });
    }
    reportSignals(signals);
  };

  // --- the pinned unit -------------------------------------------------------

  const pinSentence = pin ? story.sentences[pin.sentence] : undefined;
  const pinKey = pin && pinSentence ? pinLookupKey(pinSentence, pin) : null;
  const pinRange = pin && pinSentence ? pinnedTokens(pinSentence, pin) : null;

  /** Fetch the pinned unit's entry, forgetting an earlier failure so it shows as loading. */
  const loadPinned = () => {
    if (!pinKey) return;
    if (lookup.failed(pinKey.entSeq, pinKey.surface, pinKey.reading))
      lookup.invalidate(pinKey.entSeq, pinKey.surface, pinKey.reading);
    lookup.load(pinKey.entSeq, pinKey.surface, pinKey.reading);
  };
  useEffect(() => {
    loadPinned();
    // Only a new pin loads: a failure waits for Retry rather than looping.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, story]);

  /**
   * The Learner is taking the selection to `sentence`: hold Read Aloud. Story
   * playback then resumes from the new selection; a one-sentence replay of
   * another sentence has nothing to resume there, so it stops.
   */
  const holdReadAloud = (sentence: number) => {
    const { state } = readAloud;
    if (state.status !== "loading" && state.status !== "playing" && state.status !== "paused") return;
    if (state.mode === "sentence" && state.index !== sentence) readAloud.stop();
    else readAloud.pause(sentence);
  };

  // --- tapping and stepping --------------------------------------------------

  const tokenNodes = useRef(new Map<string, MeasurableNode>());
  const areaRef = useRef<MeasurableNode | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollY = useRef(0);
  /** The Save bar's measured height; it lies over the foot of the story area. */
  const saveBarHeight = useRef(0);

  // Real measuring: RN hands refs a measureInWindow. The jsdom test host has
  // neither that method nor a viewport, so tests inject both (see props).
  // measureInWindow invokes its callback SYNCHRONOUSLY on Fabric — the only
  // architecture in RN 0.88 (the legacy arch was removed) — which is why
  // reading `rect` right after the call below is correct.
  const defaultMeasure = (_testID: string, node: MeasurableNode | null): Rect | null => {
    if (!node || typeof node.measureInWindow !== "function") return null;
    let rect: Rect | null = null;
    node.measureInWindow((x: number, y: number, width: number, height: number) => {
      rect = { x, y, width, height };
    });
    return rect;
  };
  const measure = measureProp ?? defaultMeasure;

  /** Scroll only when the word is outside the story area (marks move nothing, so it can be measured now). */
  const scrollIntoView = ({ sentence, index }: TokenRef) => {
    const id = `${sentence}-${index}`;
    const word = measure(`token-${id}`, tokenNodes.current.get(id) ?? null);
    const area = measure("story-scroll", areaRef.current);
    if (!word || !area) return;
    const above = word.y - (area.y + SCROLL_MARGIN);
    // While the Save bar shows, the story area ends above it.
    const covered = saveNote ? saveBarHeight.current : 0;
    const below = word.y + word.height - (area.y + area.height - covered - SCROLL_MARGIN);
    const by = above < 0 ? above : below > 0 ? below : 0;
    if (by !== 0) scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current + by), animated: true });
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = e.nativeEvent.contentOffset.y;
  };

  const onTokenPress = (ref: TokenRef) => {
    holdReadAloud(ref.sentence);
    setSelected(ref.sentence);
    setPin(tapPin(story.sentences, pin, ref));
  };

  const step = (next: Pin) => {
    holdReadAloud(next.sentence);
    setSelected(next.sentence);
    setPin(next);
    scrollIntoView(next);
  };

  // Punctuation or the space around the words: just the sentence. Read Aloud
  // jumps there and carries on.
  const selectSentence = useCallback((sentenceIndex: number) => {
    setSelected(sentenceIndex);
    setPin(null);
  }, []);

  // --- windows ---------------------------------------------------------------

  const windowSentence = windowPin ? story.sentences[windowPin.sentence] : undefined;
  const windowKey = windowPin && windowSentence && windowPin.kind !== "grammar" ? pinLookupKey(windowSentence, windowPin) : null;
  const windowEntry = windowKey ? lookup.peek(windowKey.entSeq, windowKey.surface, windowKey.reading) : undefined;
  const windowSpan =
    windowPin && windowSentence && windowPin.kind === "grammar" ? pinGrammarSpan(windowSentence, windowPin) : null;
  const closeWindow = () => setWindowPin(null);

  // --- Save and Change list --------------------------------------------------

  // Bumped whenever the shown Story changes, so a save that finishes later knows.
  const storyRun = useRef(0);
  // Bumped whenever the "Change list" sheet opens or closes, so an operation
  // knows whether the sheet it started from is still there to show a failure.
  const sheetRun = useRef(0);
  const currentRuns = () => ({ story: storyRun.current, sheet: sheetRun.current });
  const listName = (listId: string) =>
    lists.state.status === "ready" ? lists.state.lists.find((l) => l.id === listId)?.name : undefined;
  const savedNote = (name: string | undefined, saved: SavedItem | undefined): SaveNote => ({
    message: name ? { k: "reader.savedToList", params: { list: name } } : { k: "reader.savedToListYours" },
    saved,
  });

  /** One list operation at a time. */
  const exclusively = async (operation: () => Promise<void>) => {
    if (saveBusyRef.current) return;
    saveBusyRef.current = true;
    setSaveBusy(true);
    try {
      await operation();
    } finally {
      saveBusyRef.current = false;
      setSaveBusy(false);
    }
  };

  const save = (item: ItemListAddRequest, listId: string) =>
    exclusively(async () => {
      const run = storyRun.current;
      setSaveNote(null);
      const res = await lists.addToList(listId, item);
      // After a Story change the bar still says what happened, but offers nothing.
      const saved = run === storyRun.current ? { item, listId } : undefined;
      setSaveNote(
        res.ok
          ? savedNote(listName(listId), saved)
          : { message: { k: "reader.saveFailed", params: { message: res.message } } },
      );
    });

  const closeSheet = () => {
    sheetRun.current += 1;
    setMoving(null);
    setSheetError(null);
  };

  /** A failure goes to the sheet the operation started from, or to the Save bar once that has closed. */
  const sheetFailed = (sheet: number, message: EntryRef) => {
    if (sheet === sheetRun.current) setSheetError(message);
    else setSaveNote({ message });
  };

  /** Add first, and only then remove: a failure part way never loses the item. */
  const move = async (
    { item, listId: from }: SavedItem,
    to: string,
    toName?: string,
    runs = currentRuns(),
  ) => {
    setSheetError(null);
    const added = await lists.addToList(to, item);
    if (!added.ok) {
      sheetFailed(runs.sheet, { k: "reader.saveFailed", params: { message: added.message } });
      return;
    }
    const removed = await lists.removeFromList(from, item);
    const current = runs.story === storyRun.current;
    // Saves wait for this one, so an open sheet is about this item, and names the list it has just left.
    if (current) closeSheet();
    const name = toName ?? listName(to);
    setSaveNote(
      removed.ok
        ? savedNote(name, current ? { item, listId: to } : undefined)
        : {
            message: {
              k: "mobile.readerInBothLists",
              params: { from: listName(from) ?? "", to: name ?? "", message: removed.message },
            },
          },
    );
  };

  const createAndMove = (saved: SavedItem, name: string) =>
    exclusively(async () => {
      // Read before the create: the Story or the sheet may be gone by the time it answers.
      const runs = currentRuns();
      setSheetError(null);
      const created = await lists.createList({ name, boosting: false });
      // Create-then-move only after a successful create.
      if (created.ok && created.list) return move(saved, created.list.id, created.list.name, runs);
      sheetFailed(
        runs.sheet,
        created.ok
          ? { k: "reader.saveFailedListVanished" }
          : { k: "reader.saveFailed", params: { message: created.message } },
      );
    });

  // --- the pinned row --------------------------------------------------------

  const item = pin && pinSentence ? pinItem(pinSentence, pin) : null;
  const saveItem: ItemListAddRequest | null = item ? { itemKind: item.kind, itemRef: item.ref } : null;
  const { defaultListId } = lists;
  const grammarSpan = pin && pinSentence ? pinGrammarSpan(pinSentence, pin) : null;
  const previous = pin ? stepPin(story.sentences, pin, -1) : null;
  const following = pin ? stepPin(story.sentences, pin, 1) : null;
  const pinEntry = pinKey ? lookup.peek(pinKey.entSeq, pinKey.surface, pinKey.reading) : undefined;
  const pinActions: PinActions = {
    onPrev: previous ? () => step(previous) : null,
    onNext: following ? () => step(following) : null,
    onDictionary:
      pin && pinSentence && pinEntry
        ? () => {
            const signal = pinSignal(pinSentence, pin);
            if (signal) reportSignals([signal]);
            setWindowPin(pin);
          }
        : null,
    onGrammar:
      pin && grammarSpan
        ? () => {
            reportSignals([{ itemKind: "grammar", itemRef: grammarSpan.grammarPointId, reason: "lookup" }]);
            setWindowPin({ ...pin, kind: "grammar" });
          }
        : undefined,
    onSave: saveItem && defaultListId && !saveBusy ? () => void save(saveItem, defaultListId) : null,
    onClose: () => setPin(null),
  };

  // --- stable per-token handlers --------------------------------------------
  // Token props (and StoryParagraph props) keep identical identity across
  // renders: handler objects are built once per token and read the current
  // closure through a ref, so React.memo(StoryParagraph) actually skips
  // paragraphs that a header note or panel update cannot change.

  const pressRef = useRef(onTokenPress);
  // The ref refreshes after each commit (react-hooks forbids writing refs in
  // the render body). Its reader runs from a touch event, which always lands
  // after the effects have flushed, so it never sees a stale closure.
  useEffect(() => {
    pressRef.current = onTokenPress;
  });

  const tokenHandlers = useMemo(() => {
    const make = (sentenceIndex: number, index: number): TokenHandlers => ({
      onPress: () => pressRef.current({ sentence: sentenceIndex, index }),
      ref: (node) => {
        if (node) tokenNodes.current.set(`${sentenceIndex}-${index}`, node);
        else tokenNodes.current.delete(`${sentenceIndex}-${index}`);
      },
    });
    const bySentence = story.sentences.map((sen, i) => sen.tokens.map((_token, j) => make(i, j)));
    return (sentenceIndex: number, index: number) => bySentence[sentenceIndex][index];
  }, [story]);

  /** Everything that belongs to the Story on screen. */
  const resetStory = useCallback(() => {
    storyRun.current += 1;
    signaled.current = new Set();
    // Move the ScrollView itself, so scrollY stays true and the next Story opens at its top.
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    scrollY.current = 0;
    sheetRun.current += 1;
    setSelected(null);
    setPin(null);
    setWindowPin(null);
    setMoving(null);
    setSheetError(null);
    setSaveNote(null);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting per-Story state on Story change is the point
    resetStory();
    setNavStory(null);
  }, [openStory.id, resetStory]);

  // Android Back unwinds one layer at a time, and only one listener is ever
  // attached (issue #13's pattern), so a press can never pop twice. The sheet
  // and windows are Dialogs whose onOpenChange also fires on Back: on Android
  // the dialog consumes the key press, so that path never reaches this
  // listener — the pairing is a deliberate double safety, not a double-pop.
  useHardwareBack(true, () => {
    if (moving) {
      closeSheet();
      return;
    }
    if (windowPin) {
      closeWindow();
      return;
    }
    onBack();
  });

  // --- footer: read, rating, practice, prev/next (issue #45) -----------------

  const libraryItems = view.library.status === "ready" ? view.library.page.items : [];
  const positionInLibrary = libraryItems.findIndex((item) => item.id === story.id);
  // Newest-first: the Story before this one in the page is newer, the one
  // after it older. The walk is local — adjacent bodies already arrived with
  // the Library page — so flipping pages costs no request.
  const navTo = (delta: number) => {
    const target = positionInLibrary >= 0 ? libraryItems[positionInLibrary + delta] : undefined;
    if (!target) return;
    resetStory();
    setNavStory(target);
  };

  return (
    <View
      style={styles.fill}
      accessibilityLabel={tp("mobile.readerScreenAria")}
    >
      <View style={styles.header} className="border-b border-border">
        <View style={styles.headerRow}>
          <Pressable
            testID="back-to-stories"
            accessibilityRole="button"
            accessibilityLabel={tp("reader.backToStories")}
            onPress={onBack}
            style={styles.backButton}
          >
            <Icon name="chevron-left" size="lg" strokeWidth={2.5} className="text-primary" />
          </Pressable>
          <Text className="text-body text-foreground" style={styles.headerTitle} numberOfLines={1}>
            {story.title}
          </Text>
        </View>
        <View style={styles.headerMeta}>
          {story.titleEn ? (
            <Pressable
              testID="reader-title-translation"
              accessibilityRole="button"
              accessibilityLabel={tp("mobile.readerTitleAria")}
              accessibilityHint={
                titleEnRevealed ? tp("mobile.readerTapToHideTranslation") : tp("mobile.readerTapToShowTranslation")
              }
              onPress={() => setTitleEnRevealed((v) => !v)}
              style={styles.titleTranslation}
            >
              {/* The translation text stays in the tree either way (issue #45):
                  Android has no filter, so a hidden translation is made invisible
                  with opacity. Not `color: "transparent"` — that inline style
                  outranks the colour class and Android falls back to the default
                  black instead of painting nothing, which showed the hidden
                  translation as black text on the dark palette. */}
              <Text
                className="text-small text-muted-foreground"
                style={titleEnRevealed ? styles.titleEn : [styles.titleEn, { opacity: 0 }]}
                numberOfLines={1}
              >
                {story.titleEn}
              </Text>
              {titleEnRevealed ? null : (
                <T k="mobile.readerTitleHiddenNote" className="text-caption text-muted-foreground" />
              )}
            </Pressable>
          ) : null}
          {/* English keeps the pre-#125 meta line byte-for-byte; Japanese speaks
              the same facts through the table (web reader parity). */}
          {language === "en" ? (
            <Text className="text-caption text-muted-foreground" numberOfLines={1}>
              {storyMetaEn(story)}
            </Text>
          ) : (
            <TableText segments={storyCardMetaRuby(story, language)} className="text-caption text-muted-foreground" />
          )}
        </View>
      </View>

      {/* The Reading Panel is the fixed area ABOVE the story: the story scrolls
          under it, and the panel's one fixed box switches between sentence-mode
          and word-mode. */}
      <ReadingPanel
        story={story}
        selected={selected}
        pin={pin}
        actions={pinActions}
        reading={reading}
        lookup={lookup}
        onRetryLookup={loadPinned}
        onUnblur={onUnblur}
        onReplay={readAloud.available && selected !== null ? () => readAloud.playSentence(selected) : undefined}
      />

      <View
        style={styles.fill}
        ref={(node) => {
          areaRef.current = node as unknown as MeasurableNode | null;
        }}
      >
        <ScrollView
          testID="story-scroll"
          ref={scrollRef}
          style={styles.fill}
          contentContainerStyle={styles.storyContent}
          onScroll={onScroll}
          scrollEventThrottle={16}
          accessibilityLabel={tp("mobile.readerStoryTextAria")}
        >
          {/* 40 characters of the saved Story text size, centred serif (plan 4.1). */}
          <View
            testID="story-column"
            className={`text-center ${jp.regular}`}
            style={[styles.column, { width: columnWidthPx }]}
          >
            {story.sentences.map((sen, i) => (
              <StoryParagraph
                key={i}
                sentence={sen}
                sentenceIndex={i}
                selected={selected === i}
                pinFirst={pin?.sentence === i && pinRange ? pinRange.first : -1}
                pinLast={pin?.sentence === i && pinRange ? pinRange.last : -1}
                handlers={tokenHandlers}
                onSelect={selectSentence}
                fontSizePx={fontSizePx}
                lineHeightPx={lineHeightPx}
              />
            ))}
          </View>
          {view.questions.length > 0 ? (
            <View style={styles.questions}>
              <View style={styles.questionHeading}>
                <T k="reader.comprehension" className="text-small font-semibold uppercase text-muted-foreground" />
              </View>
              {view.questions.map((q) => (
                <View key={q.position} style={styles.question}>
                  <Text className="text-body text-foreground">
                    {q.promptJa}
                  </Text>
                  <View style={styles.options}>
                    {q.optionsJa.map((option, j) => (
                      <Pressable
                        key={j}
                        accessibilityRole="button"
                        accessibilityLabel={tp("reader.answerOption", { n: j + 1, option })}
                        accessibilityState={{ disabled: q.result !== null }}
                        disabled={q.result !== null}
                        onPress={() => void view.answer(q.position, j)}
                        style={styles.optionButton}
                        className="border-border bg-card"
                      >
                        <Text className="text-body text-foreground">
                          {option}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  {q.result ? (
                    <T
                      k={q.result.correct ? "reader.correct" : "reader.notQuite"}
                      className={q.result.correct ? "text-small text-primary" : "text-small text-destructive"}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
        </ScrollView>
        {/* The Save bar lies over the foot of the story, so nothing shifts when
            it comes and goes. The live region stays mounted to announce it. */}
        <View
          testID="save-bar"
          role="status"
          accessibilityLiveRegion="polite"
          onLayout={(e) => {
            // The bar sits `bottom` above the edge of the story area, so that gap is covered too.
            const { height } = e.nativeEvent.layout;
            saveBarHeight.current = height > 0 ? height + styles.saveBar.bottom : 0;
          }}
          style={styles.saveBar}
        >
          {saveNote ? (
            <View testID="save-note" className="border border-border bg-card" style={styles.saveNote}>
              <View style={styles.saveNoteText}>
                <T k={saveNote.message.k} params={saveNote.message.params} className="text-small text-foreground" />
              </View>
              {saveNote.saved ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={tp("mobile.readerChangeList")}
                  onPress={() => {
                    sheetRun.current += 1;
                    setSheetError(null);
                    setMoving(saveNote.saved ?? null);
                  }}
                  className="rounded-md active:bg-muted"
                  style={styles.changeList}
                >
                  <Labeled>
                    <T k="mobile.readerChangeList" className="text-small text-primary" />
                  </Labeled>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {/* The Story's own actions live in a footer bar (issue #45 — out of the
          header, where they crowded the title). */}
      <View style={styles.footer} className="border-t border-border bg-card">
        {/* Groups, not nine loose buttons: when the row has to wrap on a phone it
            wraps between nav / status / Practice, never inside a button. The nav
            buttons are icon-only — same accessibility labels, and the row fits one
            line at 400dp. */}
        <View style={styles.footerGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tp("reader.prevStoryAria")}
            accessibilityState={{ disabled: positionInLibrary <= 0 }}
            disabled={positionInLibrary <= 0}
            onPress={() => navTo(-1)}
            style={styles.footerButton}
          >
            <Icon name="chevron-left" size="sm" strokeWidth={2.5} className="text-muted-foreground" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tp("reader.nextStoryAria")}
            accessibilityState={{ disabled: positionInLibrary < 0 || positionInLibrary >= libraryItems.length - 1 }}
            disabled={positionInLibrary < 0 || positionInLibrary >= libraryItems.length - 1}
            onPress={() => navTo(1)}
            style={styles.footerButton}
          >
            <Icon name="chevron-right" size="sm" strokeWidth={2.5} className="text-muted-foreground" />
          </Pressable>
        </View>
        <View style={styles.footerSpacer} />
        <View style={styles.footerGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tp(story.readAt != null ? "reader.unmarkReadAria" : "stories.markRead")}
            onPress={() => void (story.readAt != null ? view.clearRead(story.id) : view.setRead(story.id))}
            style={styles.footerButton}
          >
            {story.readAt != null ? <Icon name="check" size="sm" className="text-primary" /> : null}
            <T
              k="reader.read"
              className={story.readAt != null ? "text-small text-primary" : "text-small text-muted-foreground"}
            />
          </Pressable>
          <RatingButtons view={view} storyId={story.id} rating={story.rating} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("reader.practiceThis")}
          onPress={() => onPractice?.(story.id)}
          style={styles.footerButton}
          className="bg-primary"
        >
          <T k="nav.practice" className="text-small text-primary-foreground" />
        </Pressable>
      </View>

      <ReadAloudBar readAloud={readAloud} />

      {windowSpan ? <GrammarWindow span={windowSpan} onClose={closeWindow} /> : null}
      {windowEntry ? (
        // Dictionary is disabled until the entry is cached, so this renders with
        // real content, never a stub.
        <DictionaryWindow client={client} entry={windowEntry} onClose={closeWindow} readAloud={readAloud} />
      ) : null}

      {moving && lists.state.status === "ready" ? (
        <SaveToSheet
          lists={lists.state.lists.filter((l) => l.id !== moving.listId)}
          defaultListId={lists.state.defaultListId}
          busy={saveBusy}
          error={sheetError}
          onClose={closeSheet}
          onMoveToList={(listId) => void exclusively(() => move(moving, listId))}
          onCreateAndMove={(name) => void createAndMove(moving, name)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    flexDirection: "column",
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
  },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  backButton: { paddingVertical: 10, paddingRight: 8 },
  headerTitle: { flex: 1, fontWeight: "600" },
  titleTranslation: { paddingVertical: 2 },
  titleEn: {},
  questionHeading: { fontWeight: "600", marginBottom: 6 },
  column: { alignSelf: "center", maxWidth: "100%" },
  questions: { marginTop: 20, paddingTop: 12 },
  question: { marginBottom: 16, gap: 6 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  optionButton: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap", // narrow phones: the groups wrap instead of clipping
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  footerGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 0, // a group moves to the next line whole, or not at all
  },
  footerButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    borderRadius: 8,
    flexShrink: 0,
  },
  footerSpacer: { flex: 1, minWidth: 4 },
  storyContent: { paddingBottom: SAVE_BAR_SPACE },
  saveBar: { position: "absolute", left: 8, right: 8, bottom: 8 },
  saveNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 4,
    minHeight: 52,
    elevation: 4,
  },
  saveNoteText: { flex: 1 },
  changeList: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: "center", justifyContent: "center" },
});
