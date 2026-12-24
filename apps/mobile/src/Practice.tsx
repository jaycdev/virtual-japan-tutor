import type { ApiClient } from "@vjt/api-client";
import {
  displayPrompt,
  pluralEn,
  PRACTICE_MODES,
  usePractice,
  useT,
  type PracticeMode,
  type PracticeView,
  type ReadAloudPlayer,
  type RunMode,
} from "@vjt/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "./components/ui/icon.tsx";
import { T } from "./components/Text.tsx";
import { ChoiceCard } from "./practice/ChoiceCard.tsx";
import { ConfusableCard } from "./practice/ConfusableCard.tsx";
import { DictationCard } from "./practice/DictationCard.tsx";
import { KanjiWordCard } from "./practice/KanjiWordCard.tsx";
import { MinedCard } from "./practice/MinedCard.tsx";
import { ParticleCard } from "./practice/ParticleCard.tsx";
import { RunResults } from "./practice/RunResults.tsx";
import { SceneCard } from "./practice/SceneCard.tsx";
import { Card, PrimaryAction, SecondaryAction } from "./practice/shared.tsx";
import { EmptyState, InlineError, Skeleton } from "./state/states.tsx";

/**
 * Practice Sessions (issue #9; rebuilt on the new design for issue #46): one
 * session drawn from the Focus Set, one exercise at a time on a centred card,
 * every answer recorded server-side. The exercise on screen stays up after
 * answering so the Learner sees what was right; Continue moves on. A Practice
 * Mode is the same session with its own cards (practice/).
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
  active,
  createPlayer,
}: {
  client: ApiClient;
  seed?: number;
  /** Empty-state action: take the Learner to their Item Lists. */
  onOpenWordLists?: () => void;
  /** False while the screen is not focused: Listening Dictation's audio stops. */
  active?: boolean;
  /** Its audio player; tests pass a fake. */
  createPlayer?: () => ReadAloudPlayer;
}) {
  const practice = usePractice(client);
  const { tp } = useT();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  // The exercise on screen. It stays up after answering so the Learner sees
  // what was right — even after the last answer flips the session to done;
  // Continue is what moves on to the results.
  const [shownId, setShownId] = useState<string | null>(null);
  // Deep-linked from a Story footer (#46): no Start tap — the session begins
  // immediately, seeded from the Story so the link is reproducible. Keyed on
  // the seed, not a fired-once flag: arriving with a different Story's seed
  // must start that session too instead of leaving the old one up
  // (#46 review B4). The ref still swallows Strict Mode's double effect.
  const startedSeed = useRef<number | undefined>(undefined);
  const startSession = useCallback(
    (startSeed?: number, mode?: PracticeMode) => {
      setShownId(null);
      void practice.start(startSeed, mode);
    },
    [practice],
  );

  // "Go again" and Retry after a failed start repeat the last one asked for.
  const startAgain = () => {
    setShownId(null);
    void practice.again();
  };

  useEffect(() => {
    if (seed === undefined || startedSeed.current === seed) return;
    startedSeed.current = seed;
    startSession(seed);
  }, [practice, seed, startSession]);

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

  const answerShown = (exerciseId: string, optionId: string) => {
    setShownId(exerciseId);
    void practice.answer(exerciseId, optionId);
  };

  const answerTyped = (exerciseId: string, text: string) => {
    setShownId(exerciseId);
    void practice.submitText(exerciseId, text);
  };

  const showAnswer = (exerciseId: string) => {
    setShownId(exerciseId);
    void practice.giveUp(exerciseId);
  };

  const skipShown = (exerciseId: string) => {
    setShownId(exerciseId);
    void practice.skip(exerciseId);
  };

  const runMode = PRACTICE_MODES.find((m) => m.mode === practice.mode);

  const shown = shownId ? practice.exercises.find((ex) => ex.id === shownId) : undefined;
  // After the session completes, the card stays up only while the last answer's
  // feedback is on screen; otherwise the results (or the empty state) show.
  const card = practice.state === "done" ? (shown?.feedback ? shown : null) : (shown ?? practice.current);
  const typedUp =
    (practice.state === "active" || practice.state === "done") &&
    Boolean(card?.scene || card?.kanji?.step === "reading" || card?.dictation || card?.mined || card?.particle);
  // While a text box is up, keep the bottom of the card (the box, its buttons and
  // Continue) in view as the keyboard or the feedback changes the space.
  const followScene = () => {
    if (typedUp) scrollRef.current?.scrollToEnd({ animated: true });
  };

  const typed = card && {
    onContinue,
    onRetry: () => void practice.retry(),
    onSubmit: (text: string) => answerTyped(card.id, text),
    onGiveUp: () => showAnswer(card.id),
  };
  // Once done, the card is only up to show the last answer.
  const pick = practice.state === "done" ? () => undefined : answerShown;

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
              onRetry={startAgain}
              onStart={() => startSession()}
              onStartMode={(mode) => startSession(undefined, mode)}
            />
          ) : practice.state === "starting" ? (
            <StartingCard mode={runMode} />
          ) : card?.dictation ? (
            <DictationCard
              client={client}
              practice={practice}
              current={card}
              dictation={card.dictation}
              active={active}
              createPlayer={createPlayer}
              onSkip={() => skipShown(card.id)}
              {...typed!}
            />
          ) : card?.particle ? (
            <ParticleCard key={card.id} practice={practice} current={card} particle={card.particle} {...typed!} />
          ) : card?.mined ? (
            <MinedCard key={card.id} practice={practice} current={card} mined={card.mined} {...typed!} />
          ) : card?.scene ? (
            <SceneCard key={card.id} practice={practice} current={card} scene={card.scene} {...typed!} />
          ) : card?.kanji ? (
            <KanjiWordCard
              key={card.id}
              practice={practice}
              current={card}
              word={card.kanji}
              onAnswer={pick}
              {...typed!}
            />
          ) : card?.confusable ? (
            <ConfusableCard
              practice={practice}
              current={card}
              sentence={card.confusable}
              onContinue={onContinue}
              onRetry={() => void practice.retry()}
              onAnswer={pick}
            />
          ) : card ? (
            // The final answer's feedback stays on screen until Continue, so the
            // Learner sees the last exercise's result too.
            <ChoiceCard
              practice={practice}
              current={card}
              onContinue={onContinue}
              onRetry={() => void practice.retry()}
              onAnswer={pick}
            />
          ) : practice.exercises.length === 0 ? (
            // The Focus Set had nothing to build from: not a stuck session, a
            // state with one clear next step. A "complete" session of nothing
            // would otherwise read as a 0-of-0 score (#46 review).
            <NothingToPractise onOpenWordLists={onOpenWordLists} />
          ) : practice.state === "done" ? (
            runMode ? (
              <RunResults practice={practice} mode={runMode} onAgain={startAgain} />
            ) : (
              <PracticeResults practice={practice} onAgain={startAgain} />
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
  onStartMode,
}: {
  error: string | null;
  onRetry: () => void;
  onStart: () => void;
  onStartMode: (mode: RunMode["mode"]) => void;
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
      <View className="gap-3 border-t border-border pt-3">
        <T k="practice.modesHeading" accessibilityRole="header" className="text-small font-semibold text-foreground" />
        {PRACTICE_MODES.map((mode) => (
          <View key={mode.mode} className="gap-2">
            <T k={mode.intro} className="text-body text-muted-foreground" />
            <SecondaryAction
              label={<T k={mode.name} className="text-body font-semibold text-secondary-foreground" />}
              accessibilityLabel={tp(mode.name)}
              onPress={() => onStartMode(mode.mode)}
            />
          </View>
        ))}
      </View>
    </Card>
  );
}

function StartingCard({ mode }: { mode: RunMode | undefined }) {
  return (
    <Card>
      <T k={mode?.building ?? "practice.building"} className="text-body text-muted-foreground" />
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
