import type { ApiClient, Story, WeakSignalRequest } from "@vjt/api-client";
import {
  coveringPhrase,
  coveringSpan,
  holdSignal,
  IDLE,
  dictionaryKey,
  dictionaryKeys,
  menuOptions,
  hintOnly,
  opensPhraseEntry,
  optionAt,
  reduceHold,
  saveableItem,
  storyCardMetaRuby,
  storyMetaEn,
  useEntryLookup,
  useItemLists,
  useReadAloud,
  useReadingSettings,
  useT,
  type DictionaryRow,
  type EntryRef,
  type MeasurableNode,
  type MenuOptionId,
  type ReadAloudPlayer,
  type Rect,
  type StoryView,
  type TokenRef,
} from "@vjt/core";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeSyntheticEvent,
  type NativeTouchEvent,
} from "react-native";

import { secureKeyValueStore } from "../keyValueStore.ts";
import { useHardwareBack } from "../useHardwareBack.ts";
import { T, TableText } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { useStoryTextSize } from "../storysize/index.tsx";
import { createExpoAudioPlayer } from "./audioPlayer.ts";
import { RatingButtons } from "./parts.tsx";
import { ReadAloudBar } from "./ReadAloudBar.tsx";
import { ReadingPanel, type LookedTarget } from "./ReadingPanel.tsx";
import { StoryParagraph, type TokenHandlers } from "./StoryText.tsx";
import { SaveToSheet } from "./SaveToSheet.tsx";
import { TokenMenu } from "./TokenMenu.tsx";
import { DictionaryWindow, GrammarWindow } from "./Windows.tsx";

/**
 * The mobile Story reader (issues #14, #45): a fixed Reading Panel sits above
 * the story, which scrolls under it. The story itself is a centred serif
 * column 40 characters wide at the saved Story text size. Pressing a token
 * selects its sentence, switches the panel to word-mode for that word, and
 * starts the hold timer. The gesture itself runs on the pure holdMenu machine
 * (reduceHold through useReducer), so the machine's unit tests guard shipped
 * code: a hold past lookupHoldMs opens the Lookup Menu at the finger — that
 * hold is the Weak Signal — and lifting over a menu option runs it
 * (Dictionary / Grammar open centred windows, Save writes to the Default
 * List, Save to… opens the bottom sheet); anywhere else the release cancels.
 *
 * The Reading Panel's word-mode `looked` target follows the touch gesture, so
 * the panel, the lookup cache and the menu all share one path.
 *
 * Scrolling vs. the gesture (issue #14 review): the story ScrollView is only
 * frozen while the Lookup Menu is up. A swipe that merely starts on text,
 * before any hold elapses, stays scrollable — the ScrollView takes the touch,
 * the token's responder is terminated, and the reducer's cancel guard means
 * the stale timer cannot open a menu afterwards. Tokens therefore accept
 * termination requests except while their menu is open; once the menu is up
 * the scroll freeze plus the refusal protect slide-and-release. (Manual
 * checklist: verify swipe-to-scroll starting on text, and slide-and-release,
 * on a real Android device.)
 *
 * The footer bar carries the per-Story actions (#45 moved them out of the
 * header): mark read/unmark, the rating thumbs, "Practice this Story" (the
 * host's practice queue), and Previous/Next story. Prev/Next walk the
 * Library page the Learner is already on, newest-first, WITHOUT a fetch: the
 * adjacent Story bodies ride in `view.library.page.items`.
 *
 * Android Back unwinds one layer at a time: sheet, then window, then menu,
 * then back out to whichever view opened the Story (Today's Story or the
 * Library).
 */

const sameRef = (a: TokenRef, b: TokenRef) => a.sentence === b.sentence && a.index === b.index;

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
  /** Overrides the menu measuring (jsdom reports no geometry — tests inject rects). */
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
  // The token whose sentence background is lit (issue #45: the mark belongs to
  // the tapped word, not to a paragraph-wide container).
  const [selectedToken, setSelectedToken] = useState<TokenRef | null>(null);
  // The title's English translation reveals transiently in the header too
  // (issue #34 parity): never saved, never a Weak Signal.
  const [titleEnRevealed, setTitleEnRevealed] = useState(false);
  // Prev/Next story walks the loaded Library page in place (#45): the shown
  // Story is a local override until the route/view opens one for real.
  const [navStory, setNavStory] = useState<Story | null>(null);
  const story = navStory ?? openStory;
  // Read Aloud (issue #143): it moves the selection while the Story plays, and
  // never touches Weak Signals or the blur.
  const readAloud = useReadAloud({
    client,
    story: { id: story.id, title: story.title, sentenceCount: story.sentences.length },
    selected,
    setSelected,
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

  // The whole press → hold → menu gesture is one reducer (holdMenu.reduceHold):
  // phase, token, finger point and press anchor. menu / looked (panel
  // word-mode) / the scroll freeze all DERIVE from it, and the timer's
  // holdElapsed is ignored unless the state is still `press` — so a scroll
  // that terminated the responder can never be followed by a menu opening
  // behind the Learner's finger.
  const [gesture, dispatch] = useReducer(reduceHold, IDLE);
  const [menuRects, setMenuRects] = useState<Map<string, Rect> | null>(null);
  const [windows, setWindows] = useState<LookedTarget[]>([]);
  const [sheetToken, setSheetToken] = useState<TokenRef | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const saveBusyRef = useRef(false);
  // The sheet's failure and the save note are table entries (+params), not
  // resolved strings: switching the Interface Language while one shows
  // re-renders it in the new one (issue #125).
  const [sheetError, setSheetError] = useState<EntryRef | null>(null);
  const [saveNote, setSaveNote] = useState<EntryRef | null>(null);

  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHold = () => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  useEffect(() => cancelHold, []);

  // The save note fades on its own; clearing the timer on change/unmount
  // keeps a stale note from wiping a fresh one (issue #14 review, minor 9).
  useEffect(() => {
    if (!saveNote) return;
    const fade = setTimeout(() => setSaveNote(null), 5000);
    return () => clearTimeout(fade);
  }, [saveNote]);

  // Weak Signals: each (item, reason) once per open story; the server keeps
  // only the Learner's Known Items and drops the rest, so this is
  // fire-and-forget and never blocks the reader.
  const signaled = useRef<Set<string>>(new Set());
  const reportSignals = (signals: WeakSignalRequest[]) => {
    const fresh = signals.filter((s) => {
      const key = `${s.itemKind}|${s.itemRef}|${s.reason}`;
      if (signaled.current.has(key)) return false;
      signaled.current.add(key);
      return true;
    });
    if (fresh.length > 0) void lists.reportWeakSignals(fresh);
  };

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

  // --- state derived from the gesture reducer -------------------------------

  const pressedToken =
    gesture.token !== null ? story.sentences[gesture.token.sentence]?.tokens[gesture.token.index] : undefined;

  // The Dictionary rows of the pressed word (issue #97): each row's entry can fail on its own.
  const pressedSentence = gesture.token ? story.sentences[gesture.token.sentence] : undefined;
  const pressedSpan = pressedSentence && pressedToken ? coveringSpan(pressedSentence, pressedToken) : null;
  // A failed lookup (null cached) dims that row until the retry (nit 2/3).
  const rowFailed = (row: DictionaryRow) => {
    const key =
      pressedSentence && pressedToken ? dictionaryKey(pressedSentence, pressedToken, pressedSpan, row) : null;
    return key !== null && lookup.failed(key.entSeq, key.surface, key.reading);
  };
  const dictionaryFailed = rowFailed("dictionary");
  const phraseDictionaryFailed = rowFailed("phraseDictionary");

  // The Reading Panel's word-mode follows the machine: the pressed token is
  // "looked at" from press until cancel (release, terminate, or Back).
  const looked: LookedTarget | null = useMemo(() => {
    const target = gesture.token;
    if (!target) return null;
    const sen = story.sentences[target.sentence];
    const tok = sen?.tokens[target.index];
    if (!sen || !tok) return null;
    // A particle with only a hint has no entry, so its Lookup row is the grammar one.
    const span = coveringSpan(sen, tok);
    const grammar = span !== null || (tok.entSeq === undefined && tok.grammarHint !== undefined);
    // A Phrase the word sits in shows the phrase's Lookup, unless a Grammar Span claims it (issue #97).
    const phrased = !grammar && coveringPhrase(sen, tok) !== null;
    return { ...target, kind: grammar ? "grammar" : phrased ? "phrase" : "token" };
  }, [gesture.token, story]);

  const menuOpen = gesture.phase === "menu";
  // The scroll freeze belongs to the menu alone: before it, the story stays
  // scrollable so a swipe on text pans instead of hijacking the word.
  const scrollEnabled = !menuOpen;

  // Menu contents recompute while the menu is open (Item Lists may still be
  // loading, a failed dictionary lookup dims Dictionary until the retry).
  const openOptions = useMemo(() => {
    if (gesture.phase !== "menu" || !gesture.token) return [];
    const sen = story.sentences[gesture.token.sentence];
    const tok = sen?.tokens[gesture.token.index];
    if (!sen || !tok) return [];
    const listsState = lists.state;
    const defaultName =
      listsState.status === "ready"
        ? listsState.lists.find((l) => l.id === listsState.defaultListId)?.name
        : undefined;
    const span = coveringSpan(sen, tok);
    return menuOptions(
      tok,
      span,
      listsState.status === "ready",
      defaultName,
      dictionaryFailed,
      language,
      opensPhraseEntry(sen, tok, span),
      phraseDictionaryFailed,
    );
  }, [gesture.phase, gesture.token, story, lists.state, dictionaryFailed, phraseDictionaryFailed, language]);

  // --- gesture handlers ------------------------------------------------------

  const closeMenu = () => {
    cancelHold();
    dispatch({ type: "cancel" });
    setMenuRects(null);
  };

  /** Finger down on a token: select, prime the Lookup row, start the hold. */
  const onTokenGrant = (ref: TokenRef, e: NativeSyntheticEvent<NativeTouchEvent>) => {
    cancelHold();
    closeMenu();
    const sen = story.sentences[ref.sentence];
    const token = sen?.tokens[ref.index];
    if (!sen || !token) return;
    setSelected(ref.sentence);
    setSelectedToken(ref);
    dispatch({ type: "press", token: ref, x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });
    // The entries the word's Dictionary rows open: its own, and its Phrase's (issue #97).
    for (const key of dictionaryKeys(sen, token, coveringSpan(sen, token))) {
      lookup.load(key.entSeq, key.surface, key.reading);
    }

    // The timer only reads the reducer (through gestureRef) and the immutable
    // press data (the Story never changes while it is open) — never captured
    // Item Lists or Reading Settings, which arrive after the press. The menu
    // options those need are derived at render instead (see openOptions),
    // so nothing here can go stale (issue #14 review, minor 7).
    // A particle with only its catalogue hint has no menu to open (issue #98):
    // its Lookup row shows on press and there is no hold to time.
    if (hintOnly(token, coveringSpan(sen, token))) return;
    const holdMs = reading.state.status === "ready" ? reading.state.settings.lookupHoldMs : 800;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      const g = gestureRef.current;
      if (g.phase !== "press" || !g.token || !sameRef(g.token, ref)) return; // released or stolen
      dispatch({ type: "holdElapsed" });
      // The hold *is* the menu opening: one signal covers both, and unlinked
      // words simply signal nothing.
      const signal = holdSignal(token, coveringSpan(sen, token));
      if (signal) reportSignals([signal]);
    }, holdMs);
  };

  /** Finger up: before the threshold this is a tap; after it, the option under the release runs. */
  const onTokenRelease = (ref: TokenRef, e: NativeSyntheticEvent<NativeTouchEvent>) => {
    cancelHold();
    const g = gestureRef.current;
    if (g.phase !== "menu" || !g.token || !sameRef(g.token, ref)) {
      dispatch({ type: "cancel" }); // a tap: the panel returns to sentence-mode
      return;
    }
    const rects: Partial<Record<MenuOptionId, Rect>> = {};
    for (const option of openOptionsRef.current) {
      const rect = menuRects?.get(`menu-option-${option.id}`);
      if (rect) rects[option.id] = rect;
    }
    const picked = optionAt(rects, openOptionsRef.current, e.nativeEvent.pageX, e.nativeEvent.pageY);
    closeMenu();
    if (!picked) return; // released outside every live option: the menu just closes
    runMenuOption(picked, ref);
  };

  /** The responder was taken (a scroll swipe panned the story): abandon the gesture. */
  const onTokenTerminate = (ref: TokenRef) => {
    cancelHold();
    const g = gestureRef.current;
    if (g.phase === "menu" && g.token && sameRef(g.token, ref)) closeMenu();
    else dispatch({ type: "cancel" });
  };

  const runMenuOption = (option: MenuOptionId, ref: TokenRef) => {
    const sen = story.sentences[ref.sentence];
    const token = sen?.tokens[ref.index];
    if (!sen || !token) return;
    const span = coveringSpan(sen, token);
    if (option === "dictionary" || option === "phraseDictionary") {
      // The entry this row opens (issue #97): the Phrase's for the Phrase row,
      // else the word's own (the Phrase's when the word has no entry of its own).
      // Only push the window when the entry is actually there: a window
      // pushed over an empty lookup would render nothing and make the first
      // Back pop an invisible layer (issue #14 review, major 3). Failure is
      // not reachable here — a failed lookup dims the row, so optionAt never
      // picks it — this guard only covers a lookup still in flight.
      const key = dictionaryKey(sen, token, span, option);
      if (!key || lookup.peek(key.entSeq, key.surface, key.reading) === undefined) return;
      const phrased = option === "phraseDictionary" || token.entSeq === undefined;
      setWindows((w) => [...w, { ...ref, kind: phrased ? "phrase" : "token" }]);
      return;
    }
    if (option === "grammar") {
      setWindows((w) => [...w, { ...ref, kind: "grammar" }]);
      return;
    }
    const item = saveableItem(token, span);
    if (!item) return;
    if (option === "save") {
      void saveInto(lists.state.status === "ready" ? lists.state.defaultListId : null, item);
      return;
    }
    setSheetToken(ref);
  };

  /** A tap on a menu row: close the menu, then run the option. */
  const onMenuSelect = (option: MenuOptionId) => {
    const g = gestureRef.current;
    closeMenu();
    if (g.token) runMenuOption(option, g.token);
  };

  const saveInto = async (
    listId: string | null,
    item: { kind: "vocabulary" | "grammar"; ref: string },
    nameHint?: string,
  ) => {
    if (!listId) {
      setSaveNote({ k: "reader.saveListsLoading" });
      return;
    }
    if (saveBusyRef.current) return; // one save at a time, menu path and sheet path alike
    saveBusyRef.current = true;
    setSaveBusy(true);
    setSaveNote(null);
    try {
      const res = await lists.addToList(listId, { itemKind: item.kind, itemRef: item.ref });
      if (res.ok) {
        // A just-created list may not be in this callback's captured state yet —
        // the create hands back its name, so the note is honest either way.
        const found = lists.state.status === "ready" ? lists.state.lists.find((l) => l.id === listId)?.name : undefined;
        const name = found ?? nameHint;
        setSaveNote(name ? { k: "reader.savedToList", params: { list: name } } : { k: "reader.savedToListYours" });
        setSheetToken(null);
        setSheetError(null);
      } else {
        setSaveNote({ k: "reader.saveFailed", params: { message: res.message } });
      }
    } finally {
      saveBusyRef.current = false;
      setSaveBusy(false);
    }
  };

  // --- stable per-token handlers --------------------------------------------
  // Token props (and StoryParagraph props) keep identical identity across
  // gesture renders: handler objects are built once per token and read the
  // current closures through refs, so React.memo(StoryParagraph) actually
  // skips paragraphs that a header note or panel update cannot change.

  const gestureRef = useRef(gesture);
  const openOptionsRef = useRef(openOptions);
  const actionsRef = useRef({
    grant: onTokenGrant,
    release: onTokenRelease,
    terminate: onTokenTerminate,
  });
  // The refs refresh after each commit (react-hooks forbids writing refs in
  // the render body). Every reader of them — the hold timer and the token
  // handlers — runs from a timer or a touch event, which always lands after
  // the effects have flushed, so they never see a stale closure.
  useEffect(() => {
    gestureRef.current = gesture;
    openOptionsRef.current = openOptions;
    actionsRef.current = {
      grant: onTokenGrant,
      release: onTokenRelease,
      terminate: onTokenTerminate,
    };
  });

  // Handler objects are built ONCE per token (story is immutable while the
  // reader shows it): the same identity every render, so React.memo on
  // StoryParagraph genuinely skips untouched paragraphs. The objects only
  // touch refs when an event fires, never during render (react-hooks/refs).
  const tokenHandlers = useMemo(() => {
    const make = (sentenceIndex: number, index: number): TokenHandlers => {
      const ref: TokenRef = { sentence: sentenceIndex, index };
      return {
        onStartShouldSetResponder: () => true,
        onResponderGrant: (e) => actionsRef.current.grant(ref, e),
        // Sliding only moves the finger: the release point decides, so the
        // menu itself stays anchored at the press.
        onResponderMove: () => {},
        onResponderRelease: (e) => actionsRef.current.release(ref, e),
        onResponderTerminate: () => actionsRef.current.terminate(ref),
        // Let a would-be stealer (the ScrollView panning a swipe) take the
        // responder, EXCEPT while this token's menu is open — then the scroll
        // is frozen anyway and the gesture must survive to the release.
        onResponderTerminationRequest: () => gestureRef.current.phase !== "menu",
      };
    };
    const bySentence = story.sentences.map((sen, i) => sen.tokens.map((_token, j) => make(i, j)));
    return (sentenceIndex: number, index: number) => bySentence[sentenceIndex][index];
  }, [story]);

  const selectSentence = useCallback((sentenceIndex: number) => setSelected(sentenceIndex), []);

  const top = windows.length > 0 ? windows[windows.length - 1] : null;
  const topSentence = top ? story.sentences[top.sentence] : undefined;
  const topToken = topSentence?.tokens[top?.index ?? -1];
  const topSpan = top && top.kind === "grammar" && topSentence && topToken ? coveringSpan(topSentence, topToken) : null;
  // The Dictionary Entry window's key: the word's own entry, or the phrase's when
  // the window was opened from a phrase Lookup (issue #97).
  const topKey =
    top && topSentence && topToken && top.kind === "token" && topToken.entSeq !== undefined
      ? { entSeq: topToken.entSeq, surface: topToken.surface, reading: topToken.reading }
      : top && topSentence && topToken && top.kind === "phrase"
        ? dictionaryKey(topSentence, topToken, null, "phraseDictionary")
        : null;
  const topEntry = topKey ? lookup.peek(topKey.entSeq, topKey.surface, topKey.reading) : undefined;
  const topDictionary = topKey !== null;

  const closeTopWindow = () => {
    // Both close paths — the card's × and hardware Back — come through here,
    // so they behave identically (issue #14 quality nit 1). A window is only
    // ever pushed over a cached entry (see runMenuOption), so a successful
    // lookup stays cached across closes — no refetch flicker on the next
    // press. Only a key that is FAILED at close time is forgotten, so a
    // later hold retries it. That holds for a token window and a phrase
    // window alike (topKey names the entry either one shows).
    if (topKey && lookup.failed(topKey.entSeq, topKey.surface, topKey.reading))
      lookup.invalidate(topKey.entSeq, topKey.surface, topKey.reading);
    setWindows((w) => w.slice(0, -1));
  };

  // A Story change resets the per-Story state: the panel falls back to its idle row.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resetting per-Story state on Story change is the point
    setSelected(null);
    setSelectedToken(null);
    setNavStory(null);
    setWindows([]);
    setSheetToken(null);
  }, [openStory.id]);

  // Android Back unwinds one layer at a time, and only one listener is ever
  // attached (issue #13's pattern), so a press can never pop twice. The sheet
  // and windows are Dialogs whose onOpenChange also fires on Back: on Android
  // the dialog consumes the key press, so that path never reaches this
  // listener — the pairing is a deliberate double safety, not a double-pop.
  useHardwareBack(true, () => {
    if (sheetToken) {
      setSheetToken(null);
      return;
    }
    if (windows.length > 0) {
      closeTopWindow(); // the same path as the card's × (nit 1)
      return;
    }
    if (gesture.phase === "menu") {
      closeMenu();
      return;
    }
    onBack();
  });

  // Real measuring: RN hands refs a measureInWindow. The jsdom test host has
  // neither that method nor a viewport, so tests inject both (see props).
  // measureInWindow invokes its callback SYNCHRONOUSLY on Fabric — the only
  // architecture in RN 0.88 (the legacy arch was removed) — which is why
  // reading `rect` right after the call below is correct.
  const defaultMeasure = useCallback((testID: string, node: MeasurableNode | null): Rect | null => {
    if (!node || typeof node.measureInWindow !== "function") return null;
    let rect: Rect | null = null;
    node.measureInWindow((x: number, y: number, width: number, height: number) => {
      rect = { x, y, width, height };
    });
    return rect;
  }, []);
  const measure = measureProp ?? defaultMeasure;

  // --- footer: read, rating, practice, prev/next (issue #45) -----------------

  const libraryItems = view.library.status === "ready" ? view.library.page.items : [];
  const positionInLibrary = libraryItems.findIndex((item) => item.id === story.id);
  // Newest-first: the Story before this one in the page is newer, the one
  // after it older. The walk is local — adjacent bodies already arrived with
  // the Library page — so flipping pages costs no request.
  const navTo = (delta: number) => {
    const target = positionInLibrary >= 0 ? libraryItems[positionInLibrary + delta] : undefined;
    if (!target) return;
    closeMenu();
    setWindows([]);
    setSheetToken(null);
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
          {saveNote ? (
            <View testID="save-note">
              <T k={saveNote.k} params={saveNote.params} className="text-small text-muted-foreground" />
            </View>
          ) : null}
        </View>
      </View>

      {/* The Reading Panel is the fixed area ABOVE the story: the story scrolls
          under it, and the panel's one fixed box switches between sentence-mode
          and word-mode. */}
      <ReadingPanel
        story={story}
        selected={selected}
        looked={looked}
        reading={reading}
        lookup={lookup}
        onUnblur={onUnblur}
        onReplay={readAloud.available && selected !== null ? () => readAloud.playSentence(selected) : undefined}
      />

      <ScrollView
        testID="story-scroll"
        style={styles.fill}
        scrollEnabled={scrollEnabled}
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
              selectedToken={selectedToken}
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

      {menuOpen && gesture.token ? (
        <TokenMenu
          options={openOptions}
          measure={measure}
          onRects={setMenuRects}
          onSelect={onMenuSelect}
          onDismiss={closeMenu}
        />
      ) : null}

      {top ? (
        top.kind === "grammar" && topSpan ? (
          <GrammarWindow span={topSpan} onClose={closeTopWindow} />
        ) : topDictionary && topEntry ? (
          // The window is only pushed when the entry is already cached (see
          // runMenuOption), so this renders with real content, never a stub.
          <DictionaryWindow client={client} entry={topEntry} onClose={closeTopWindow} readAloud={readAloud} />
        ) : null
      ) : null}

      {sheetToken && lists.state.status === "ready" ? (
        <SaveToSheet
          lists={lists.state.lists}
          defaultListId={lists.state.defaultListId}
          busy={saveBusy}
          error={sheetError}
          onClose={() => {
            setSheetToken(null);
            setSheetError(null);
          }}
          onSaveToList={(listId) => {
            const sen = story.sentences[sheetToken.sentence];
            const token = sen?.tokens[sheetToken.index];
            const item = token ? saveableItem(token, sen ? coveringSpan(sen, token) : null) : null;
            if (!item) return;
            void saveInto(listId, item);
          }}
          onCreateAndSave={(name) => {
            const sen = story.sentences[sheetToken.sentence];
            const token = sen?.tokens[sheetToken.index];
            const item = token ? saveableItem(token, sen ? coveringSpan(sen, token) : null) : null;
            if (!item) return;
            if (saveBusyRef.current) return;
            saveBusyRef.current = true;
            setSaveBusy(true);
            void lists
              .createList({ name, boosting: false })
              .then((created) => {
                // Create-then-save only after a successful create.
                if (created.ok && created.list) {
                  saveBusyRef.current = false;
                  return saveInto(created.list.id, item, created.list.name);
                }
                setSheetError(
                  created.ok
                    ? { k: "reader.saveFailedListVanished" }
                    : { k: "reader.saveFailed", params: { message: created.message } },
                );
                return undefined;
              })
              .finally(() => {
                saveBusyRef.current = false;
                setSaveBusy(false);
              });
          }}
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
});
