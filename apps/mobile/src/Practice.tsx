import type { ApiClient } from "@vjt/api-client";
import {
  displayPrompt,
  exerciseInstructionKey,
  pluralEn,
  usePractice,
  useT,
  type ExerciseView,
  type PracticeView,
  type StringKey,
  type TranslateParams,
} from "@vjt/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useJapaneseFont } from "./japaneseFont/index.tsx";
import { Icon } from "./components/ui/icon.tsx";
import { T } from "./components/Text.tsx";
import { SceneCard } from "./practice/SceneCard.tsx";
import { Card, PrimaryAction, SecondaryAction, SessionProgress } from "./practice/shared.tsx";
import { SpeedRunResults } from "./practice/SpeedRunResults.tsx";
import { EmptyState, InlineError, Skeleton } from "./state/states.tsx";

/**
 * Practice Sessions (issue #9; rebuilt on the new design for issue #46): one
 * session drawn from the Focus Set, one exercise at a time on a centred card,
 * every answer recorded server-side. The exercise on screen stays up after
 * answering so the Learner sees what was right; Continue moves on. A Speed-Run
 * is the same session with typed Scenes (practice/SceneCard.tsx).
 *
 * Styling is design-token classes only (plan §3): no palette colours, no
 * inline font sizes. `seed` carries the Story deep link (see practiceSeedForStory).
 */

/** Widest the exercise card grows; past this the margins take over (plan 4.3). */
const CARD_MAX_WIDTH = 560;

// The pure helpers live in @vjt/core (shared with apps/web, #78). Re-exported
// here so the existing imports and tests keep their path.
export { displayPrompt, practiceSeedForStory } from "@vjt/core";

export function Practice({
  client,
  seed,
  onOpenWordLists,
}: {
  client: ApiClient;
  seed?: number;
  /** Empty-state action: take the Learner to their Item Lists. */
  onOpenWordLists?: () => void;
}) {
  const practice = usePractice(client);
  const { tp } = useT();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  // The exercise on screen. It stays up after answering so the Learner sees
  // what was right — even after the last answer flips the session to done;
  // Continue is what moves on to the results.
  const [shownId, setShownId] = useState<string | null>(null);
  // Re-posts the answer the Learner last tried, so the InlineError's Retry can
  // send it again when the answer POST failed (#46 review B3).
  const lastAttempt = useRef<(() => void) | null>(null);
  // A Scene's answer is on its way: the send key and the button can both fire.
  const sending = useRef(false);

  // Deep-linked from a Story footer (#46): no Start tap — the session begins
  // immediately, seeded from the Story so the link is reproducible. Keyed on
  // the seed, not a fired-once flag: arriving with a different Story's seed
  // must start that session too instead of leaving the old one up
  // (#46 review B4). The ref still swallows Strict Mode's double effect.
  const startedSeed = useRef<number | undefined>(undefined);
  // The seed the current session started with, so "Practice again" runs the
  // same session the deep link asked for rather than a server-chosen one.
  const sessionSeed = useRef<number | undefined>(undefined);

  const startSession = useCallback(
    (startSeed?: number) => {
      sessionSeed.current = startSeed;
      lastAttempt.current = null;
      setShownId(null);
      void practice.start(startSeed);
    },
    [practice],
  );

  const startRun = () => {
    lastAttempt.current = null;
    setShownId(null);
    void practice.startSpeedRun();
  };

  useEffect(() => {
    if (seed === undefined || startedSeed.current === seed) return;
    startedSeed.current = seed;
    startSession(seed);
  }, [practice, seed, startSession]);

  // Retry inside the active card (B3): if the shown exercise already has
  // feedback the answer landed and it was the session refresh that failed, so
  // re-GET the session; otherwise the answer POST itself failed and the last
  // choice is re-posted.
  const retryActive = (exerciseId: string) => {
    const answered = practice.exercises.find((ex) => ex.id === exerciseId)?.feedback;
    const attempt = lastAttempt.current;
    if (answered || !attempt) {
      void practice.refresh();
    } else {
      attempt();
    }
  };

  // Continue while the session is out of step (the refresh after the answer
  // failed): retry the GET first and advance only once the server agrees, so
  // the Learner never advances onto a half-synced session (#46 review B3).
  const onContinue = () => {
    if (practice.error) {
      void practice.refresh().then((ok) => {
        if (ok) setShownId(null);
      });
      return;
    }
    setShownId(null);
  };

  // Declared alongside retryActive rather than inline: the ref-touching
  // handlers stay out of the render-scope arrow functions the hooks lint
  // (rightly) distrusts.
  const answerShown = (exerciseId: string, optionId: string) => {
    setShownId(exerciseId);
    lastAttempt.current = () => void practice.answer(exerciseId, optionId);
    lastAttempt.current();
  };

  // A typed answer or a give up. Once the server has it, Retry only refreshes:
  // re-posting would use up a Scene's free retry.
  const sendScene = (exerciseId: string, send: () => Promise<boolean>) => {
    setShownId(exerciseId);
    const attempt = () => {
      if (sending.current) return;
      sending.current = true;
      void send().then((landed) => {
        sending.current = false;
        if (landed && lastAttempt.current === attempt) lastAttempt.current = null;
      });
    };
    if (sending.current) return;
    lastAttempt.current = attempt;
    attempt();
  };

  const speedRun = practice.mode === "verb_pairs";
  const practiceAgain = () => (speedRun ? startRun() : startSession(sessionSeed.current));

  const shown = shownId ? practice.exercises.find((ex) => ex.id === shownId) : undefined;
  // After the session completes, the card stays up only while the last answer's
  // feedback is on screen; otherwise the results (or the empty state) show.
  const card = practice.state === "done" ? (shown?.feedback ? shown : null) : (shown ?? practice.current);
  const sceneUp = practice.state === "active" || practice.state === "done" ? Boolean(card?.scene) : false;
  // While a Scene is up, keep the bottom of the card (the box, its buttons and
  // Continue) in view as the keyboard or the feedback changes the space.
  const followScene = () => {
    if (sceneUp) scrollRef.current?.scrollToEnd({ animated: true });
  };

  return (
    // Android draws edge to edge, so the window does not resize for the
    // keyboard by itself. The offset is the inset the Shell puts above us.
    <KeyboardAvoidingView className="flex-1" style={styles.fill} behavior="padding" keyboardVerticalOffset={insets.top}>
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        accessibilityLabel={tp("mobile.practiceSessionAria")}
        contentContainerStyle={styles.page}
        // A press on Submit or Show answer acts at once and leaves the keyboard.
        keyboardShouldPersistTaps="handled"
        onLayout={followScene}
        onContentSizeChange={followScene}
      >
        <View className="w-full gap-4" style={styles.column}>
          {practice.state === "idle" || practice.state === "error" ? (
            <StartPractice
              error={practice.error}
              onRetry={() => (speedRun ? startRun() : startSession())}
              onStart={() => startSession()}
              onStartSpeedRun={startRun}
            />
          ) : practice.state === "starting" ? (
            <StartingCard speedRun={speedRun} />
          ) : card?.scene ? (
            <SceneCard
              key={card.id}
              practice={practice}
              current={card}
              scene={card.scene}
              onContinue={onContinue}
              onRetry={() => retryActive(card.id)}
              onSubmit={(text) => sendScene(card.id, () => practice.submitText(card.id, text))}
              onGiveUp={() => sendScene(card.id, () => practice.giveUp(card.id))}
            />
          ) : card ? (
            // The final answer's feedback stays on screen until Continue, so the
            // Learner sees the last exercise's result too.
            <ActivePractice
              practice={practice}
              current={card}
              onContinue={onContinue}
              onRetry={() => retryActive(card.id)}
              onAnswer={practice.state === "done" ? () => undefined : answerShown}
            />
          ) : practice.exercises.length === 0 ? (
            // The Focus Set had nothing to build from: not a stuck session, a
            // state with one clear next step. A "complete" session of nothing
            // would otherwise read as a 0-of-0 score (#46 review).
            <NothingToPractise onOpenWordLists={onOpenWordLists} />
          ) : practice.state === "done" ? (
            speedRun ? (
              <SpeedRunResults practice={practice} onAgain={practiceAgain} />
            ) : (
              <PracticeResults practice={practice} onAgain={practiceAgain} />
            )
          ) : (
            <T k="practice.next" className="text-body text-muted-foreground" />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function StartPractice({
  error,
  onRetry,
  onStart,
  onStartSpeedRun,
}: {
  error: string | null;
  onRetry: () => void;
  onStart: () => void;
  onStartSpeedRun: () => void;
}) {
  const { tp } = useT();
  return (
    <Card>
      {error ? <InlineError message={error} onRetry={onRetry} /> : null}
      <T k="mobile.practiceIntro" className="text-body text-muted-foreground" />
      <PrimaryAction
        label={<T k="practice.start" className="text-body font-semibold text-primary-foreground" />}
        accessibilityLabel={tp("practice.start")}
        onPress={onStart}
      />
      <View className="gap-2 border-t border-border pt-3">
        <T k="practice.speedRunIntro" className="text-body text-muted-foreground" />
        <SecondaryAction
          label={<T k="practice.speedRunStart" className="text-body font-semibold text-secondary-foreground" />}
          accessibilityLabel={tp("practice.speedRunStart")}
          onPress={onStartSpeedRun}
        />
      </View>
    </Card>
  );
}

function StartingCard({ speedRun }: { speedRun: boolean }) {
  return (
    <Card>
      <T k={speedRun ? "practice.speedRunBuilding" : "practice.building"} className="text-body text-muted-foreground" />
      <Skeleton lines={4} lineHeight={24} />
    </Card>
  );
}

/** The Focus Set has no practisable content: one line, one way forward. */
function NothingToPractise({ onOpenWordLists }: { onOpenWordLists?: () => void }) {
  return (
    <Card>
      <EmptyState
        message={<T k="practice.empty" />}
        actionLabel={<T k="practice.openLists" className="text-body font-semibold text-primary" />}
        onAction={onOpenWordLists}
      />
    </Card>
  );
}

function ActivePractice({
  practice,
  current,
  onContinue,
  onRetry,
  onAnswer,
}: {
  practice: PracticeView;
  current: ExerciseView;
  onContinue: () => void;
  onRetry: () => void;
  onAnswer: (exerciseId: string, optionId: string) => void;
}) {
  const jp = useJapaneseFont();
  const { language, tp } = useT();
  const feedback = current.feedback;
  // English keeps the server's own instruction sentence; a known kind gets its
  // table entry in the other languages (issue #125).
  const instructionKey = language === "en" ? null : exerciseInstructionKey(current.kind);
  // Settled once the answer landed; pending covers the request in flight, so
  // a double-click cannot post the same answer twice.
  const settled = feedback !== null;
  const locked = settled || practice.pending;
  // S5: when an answer lands, focus moves to Continue — a screen-reader user
  // is left at the control that advances without hunting for it. Only the
  // not-settled→settled transition fires, so a page that reloads onto already
  // answered content does not steal focus on load.
  const continueRef = useRef<ViewInstance | null>(null);
  const wasSettled = useRef(false);
  useEffect(() => {
    if (settled && !wasSettled.current) continueRef.current?.focus();
    wasSettled.current = settled;
  }, [settled]);
  return (
    <View className="gap-4">
      <SessionProgress practice={practice} current={current} />
      <Card>
        {instructionKey === null ? (
          // English (and any kind the table has never seen) keeps the server's
          // own sentence; Japanese renders the table entry through <T> so it
          // carries furigana (web parity, issue #125).
          <Text className="text-small text-muted-foreground">{current.instruction}</Text>
        ) : (
          <T k={instructionKey} className="text-small text-muted-foreground" />
        )}
        {/* The prompt is Learner content, never translated or annotated; the
            testID marks it for the furigana coverage check, as web's lang="ja" does. */}
        <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
          {displayPrompt(current.prompt)}
        </Text>
        {feedback ? (
          <View
            // The verdict appears on its own: a polite live region announces
            // it without interrupting, on both hosts (S5). The role prop (not
            // accessibilityRole="status", which RCTText rejects on Android).
            accessibilityLiveRegion="polite"
            role="status"
            aria-live="polite"
            className="flex-row flex-wrap items-center gap-2"
          >
            <Icon
              name={feedback.correct ? "circle-check" : "circle-x"}
              size="sm"
              className={feedback.correct ? "text-success" : "text-destructive"}
            />
            <T
              {...feedbackEntry(current, feedback)}
              className={`text-body font-semibold ${feedback.correct ? "text-success" : "text-destructive"}`}
            />
          </View>
        ) : null}
        <View className="gap-2">
          {current.options.map((opt) => {
            const chosen = feedback !== null && feedback.chosenOptionId === opt.id;
            const right = feedback !== null && feedback.correctOptionId === opt.id;
            return (
              <OptionButton
                key={opt.id}
                label={opt.text}
                state={feedback === null ? "open" : right ? "correct" : chosen ? "wrong" : "dim"}
                disabled={locked}
                onPress={() => onAnswer(current.id, opt.id)}
              />
            );
          })}
        </View>
        {/* A failed answer POST or failed session refresh surfaces in place
            with an explicit Retry (plan §5), not as a silent stuck card
            (#46 review B3). */}
        {practice.error ? <InlineError message={practice.error} onRetry={onRetry} /> : null}
        {settled ? (
          <PrimaryAction
            label={<T k="practice.continue" className="text-body font-semibold text-primary-foreground" />}
            accessibilityLabel={tp("practice.continue")}
            icon="chevron-right"
            onPress={onContinue}
            innerRef={continueRef}
          />
        ) : null}
      </Card>
    </View>
  );
}

/**
 * The feedback line's table entry. A miss names the right answer outright — a
 * marker on the option list alone was too easy to miss (#46 review S1). The
 * entry draws through <T>, furigana and all: T hides its reading columns from
 * assistive tech, so the surrounding live region still announces the plain
 * sentence.
 */
function feedbackEntry(
  current: ExerciseView,
  feedback: NonNullable<ExerciseView["feedback"]>,
): { k: StringKey; params?: TranslateParams } {
  if (feedback.correct) return { k: "practice.correct" };
  const answer = current.options.find((opt) => opt.id === feedback.correctOptionId)?.text;
  return answer
    ? { k: "practice.notQuiteAnswer", params: { answer } }
    : { k: "practice.notQuite" };
}

function OptionButton({
  label,
  state,
  disabled,
  onPress,
}: {
  label: string;
  state: "open" | "correct" | "wrong" | "dim";
  disabled: boolean;
  onPress: () => void;
}) {
  const border =
    state === "correct" ? "border-success" : state === "wrong" ? "border-destructive" : "border-border";
  // P1: option text sits at the body step (16/24) — title-sized options made
  // the card louder than the prompt it answers.
  const text =
    state === "correct"
      ? "text-body text-success"
      : state === "wrong"
        ? "text-body text-destructive"
        : "text-body text-foreground";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      // One row, equal padding top and bottom, content centred (S4): the old
      // flex-wrap let an option's line sit lopsided inside the box.
      className={`min-h-11 flex-row items-center justify-center gap-2 rounded-md border bg-card px-4 py-3 active:opacity-80 ${border}${state === "dim" ? " opacity-50" : ""}`}
    >
      {state === "correct" ? <Icon name="circle-check" size="sm" className="text-success" /> : null}
      {state === "wrong" ? <Icon name="circle-x" size="sm" className="text-destructive" /> : null}
      <Text className={`${text} leading-none`}>{label}</Text>
    </Pressable>
  );
}

/** itemKind as Learner-facing copy in the Interface Language, not the API's raw token. */
function HumanKind({ kind }: { kind: string }) {
  const keys = {
    kanji: "item.kanji",
    kana: "item.kana",
    grammar: "focus.grammarPoint",
    vocabulary: "item.vocabulary",
    phrase: "item.phrase",
  } as const;
  const key = keys[kind as keyof typeof keys];
  if (key === undefined)
    return (
      <Text className="text-caption text-muted-foreground">
        {kind.charAt(0).toUpperCase() + kind.slice(1)}
      </Text>
    );
  return <T k={key} className="text-caption text-muted-foreground" />;
}

function PracticeResults({ practice, onAgain }: { practice: PracticeView; onAgain: () => void }) {
  const { language, tp } = useT();
  const exercises = practice.session?.exercises ?? [];
  const items = practice.results?.items ?? [];
  // Index the misses by position so the row can quote the exercise's own
  // prompt and the option that was right, rather than the raw cloze (#46 review S2).
  const again = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.correct);
  const totalExercises = exercises.length;
  return (
    <Card>
      <T k="practice.sessionComplete" className="text-title font-semibold text-foreground" />
      <T
        k="practice.scoreLine"
        params={{
          correct: practice.results?.correct ?? 0,
          total: practice.results?.total ?? 0,
          count: totalExercises,
          plural: pluralEn(language, totalExercises),
        }}
        className="text-body text-muted-foreground"
      />
      {again.length > 0 ? (
        <View className="gap-3">
          <T k="practice.needsLook" className="text-small text-muted-foreground" />
          {again.map(({ item, index }) => {
            const exercise = practice.exercises[index];
            const answer = exercise?.options.find((opt) => opt.id === exercise.feedback?.correctOptionId)?.text;
            return (
              <View
                key={`${item.itemKind}:${item.itemRef}:${index}`}
                testID={`practice-review-${index}`}
                className="flex-row flex-wrap items-center gap-3 border-b border-border pb-3"
              >
                <Icon name="circle-x" size="sm" className="text-destructive" />
                <View className="min-w-40 flex-1 gap-1">
                  <Text className="text-body text-foreground" numberOfLines={2}>
                    {exercise ? displayPrompt(exercise.prompt) : item.itemRef}
                  </Text>
                  {answer ? (
                    <T k="practice.correctAnswer" params={{ answer }} className="text-small text-foreground" />
                  ) : null}
                </View>
                <HumanKind kind={item.itemKind} />
              </View>
            );
          })}
        </View>
      ) : (
        <T k="practice.nothingToRevisit" className="text-body text-muted-foreground" />
      )}
      <PrimaryAction
        label={<T k="practice.again" className="text-body font-semibold text-primary-foreground" />}
        accessibilityLabel={tp("practice.again")}
        onPress={onAgain}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  // Top-aligned column with a fixed top inset, card capped (plan 4.3). It is
  // deliberately not vertically centred: when feedback appears below the
  // options, a centred column shifts the whole card up under the Learner's
  // eyes (#46 review S3 — the progress bar's y must not move).
  fill: { flex: 1 },
  page: { flexGrow: 1, alignItems: "center", paddingTop: 24, paddingHorizontal: 16 },
  column: { width: "100%", maxWidth: CARD_MAX_WIDTH, gap: 16 },
});
