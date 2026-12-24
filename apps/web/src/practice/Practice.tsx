// The Practice Session screen (ui-plan 4.3, issue #78). One Exercise at a time on
// a centred card (max about 560 px), the prompt in the serif at a large size, a
// thin progress bar for the session, and calm inline feedback after each answer.
// The logic is @vjt/core's usePractice; this file only shows it for a desktop
// browser, with the keyboard as a first-class way through a whole session.
// Each card holds its own keys: ChoiceCard.tsx, TypedCard.tsx.
import type { ApiClient } from "@vjt/api-client";
import {
  pluralEn,
  PRACTICE_MODES,
  translatePlain,
  usePractice,
  useT,
  type InterfaceLanguage,
  type PracticeMode,
  type PracticeView,
  type ReadAloudPlayer,
  type RunMode,
} from "@vjt/core";
import { CircleX } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";
import { EmptyState, ErrorState, SkeletonLines } from "@/components/states";
import { ChoiceCard } from "./ChoiceCard.tsx";
import { ConfusableCard } from "./ConfusableCard.tsx";
import { DictationCard } from "./DictationCard.tsx";
import { KanjiWordCard } from "./KanjiWordCard.tsx";
import { MinedCard } from "./MinedCard.tsx";
import { ParticleCard } from "./ParticleCard.tsx";
import { RunResults } from "./RunResults.tsx";
import { SceneCard } from "./SceneCard.tsx";
import { PracticeCard, PromptText } from "./shared.tsx";

export function Practice({
  client,
  seed,
  createPlayer,
}: {
  client: ApiClient;
  seed?: number;
  /** Listening Dictation's audio player; tests pass a fake. */
  createPlayer?: () => ReadAloudPlayer;
}) {
  const practice = usePractice(client);
  const { start, again, answer, submitText, giveUp, skip, refresh, retry } = practice;
  // The exercise on screen. It stays up after answering so the Learner sees
  // what was right, even when the last answer has finished the session;
  // Continue is what moves on to the results.
  const [shownId, setShownId] = useState<string | null>(null);
  // Deep link (/practice?storyId=): the session starts on arrival, keyed on the
  // seed so a different Story's link restarts the session too. The ref swallows
  // Strict Mode's double effect.
  const startedSeed = useRef<number | undefined>(undefined);
  const startSession = useCallback(
    (startSeed?: number, mode?: PracticeMode) => {
      setShownId(null);
      void start(startSeed, mode);
    },
    [start],
  );

  // "Go again" and Retry after a failed start repeat the last one asked for.
  const startAgain = () => {
    setShownId(null);
    void again();
  };

  useEffect(() => {
    if (seed === undefined || startedSeed.current === seed) return;
    startedSeed.current = seed;
    startSession(seed);
  }, [seed, startSession]);

  // Continue while the session is out of step (the refresh after the answer
  // failed): retry the GET first and advance only once the server agrees.
  const onContinue = () => {
    if (practice.error) {
      void refresh().then((ok) => {
        if (ok) setShownId(null);
      });
      return;
    }
    setShownId(null);
  };

  const answerShown = (exerciseId: string, optionId: string) => {
    setShownId(exerciseId);
    void answer(exerciseId, optionId);
  };

  const answerTyped = (exerciseId: string, text: string) => {
    setShownId(exerciseId);
    void submitText(exerciseId, text);
  };

  const showAnswer = (exerciseId: string) => {
    setShownId(exerciseId);
    void giveUp(exerciseId);
  };

  const skipShown = (exerciseId: string) => {
    setShownId(exerciseId);
    void skip(exerciseId);
  };

  const runMode = PRACTICE_MODES.find((m) => m.mode === practice.mode);

  const shown = shownId ? practice.exercises.find((ex) => ex.id === shownId) : undefined;
  // After the session completes, the card stays up only while the last answer's
  // feedback is on screen; otherwise the results (or the empty state) show.
  const card = practice.state === "done" ? (shown?.feedback ? shown : null) : (shown ?? practice.current);

  const typed = card && {
    onContinue,
    onRetry: () => void retry(),
    onSubmit: (text: string) => answerTyped(card.id, text),
    onGiveUp: () => showAnswer(card.id),
  };

  let body: ReactNode;
  if (practice.state === "idle" || practice.state === "error") {
    body = (
      <StartPractice
        error={practice.error}
        onRetry={startAgain}
        onStart={() => startSession(seed)}
        onStartMode={(mode) => startSession(undefined, mode)}
      />
    );
  } else if (practice.state === "starting") {
    body = <StartingCard />;
  } else if (card?.dictation) {
    body = (
      <DictationCard
        client={client}
        practice={practice}
        current={card}
        dictation={card.dictation}
        createPlayer={createPlayer}
        onSkip={() => skipShown(card.id)}
        {...typed!}
      />
    );
  } else if (card?.particle) {
    body = <ParticleCard practice={practice} current={card} particle={card.particle} {...typed!} />;
  } else if (card?.mined) {
    body = <MinedCard practice={practice} current={card} mined={card.mined} {...typed!} />;
  } else if (card?.scene) {
    body = <SceneCard practice={practice} current={card} scene={card.scene} {...typed!} />;
  } else if (card?.kanji) {
    body = <KanjiWordCard practice={practice} current={card} word={card.kanji} onAnswer={answerShown} {...typed!} />;
  } else if (card?.confusable) {
    body = (
      <ConfusableCard
        practice={practice}
        current={card}
        sentence={card.confusable}
        onContinue={onContinue}
        onRetry={() => void retry()}
        onAnswer={answerShown}
      />
    );
  } else if (card) {
    body = (
      <ChoiceCard
        practice={practice}
        current={card}
        onContinue={onContinue}
        onRetry={() => void retry()}
        onAnswer={answerShown}
      />
    );
  } else if (practice.exercises.length === 0) {
    // A "complete" session of nothing would otherwise read as a 0-of-0 score the
    // Learner never played.
    body = <NothingToPractise />;
  } else if (practice.state === "done") {
    body = runMode ? (
      <RunResults practice={practice} mode={runMode} onAgain={startAgain} />
    ) : (
      <PracticeResults practice={practice} onAgain={startAgain} />
    );
  } else {
    body = (
      <p className="text-body text-muted-foreground">
        <T k="practice.next" />
      </p>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[35rem] flex-col gap-6">
      <h1 className="text-title font-semibold text-foreground">
        <T k="practice.heading" />
      </h1>
      {/* Always mounted: only its text changes, so a screen reader announces
          the starting status without a new live region appearing. No role=status
          here: the app shell's route announcer is one, and the two must not be
          confused (aria-live alone is enough for a persistent region). */}
      <p data-testid="practice-status" aria-live="polite" className="text-body text-muted-foreground">
        {practice.state === "starting" ? <T k={runMode?.building ?? "practice.building"} /> : ""}
      </p>
      {body}
    </section>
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
  return (
    <PracticeCard>
      {error ? <ErrorState message={error} onRetry={onRetry} /> : null}
      <p className="text-body text-muted-foreground">
        <T k="practice.intro" />
      </p>
      <div>
        <Button onClick={onStart}>
          <T k="practice.start" />
        </Button>
      </div>
      <PracticeModes onStart={onStartMode} />
    </PracticeCard>
  );
}

function PracticeModes({ onStart }: { onStart: (mode: RunMode["mode"]) => void }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 border-t border-border pt-5">
      <h2 id={headingId} className="text-small font-semibold text-foreground">
        <T k="practice.modesHeading" />
      </h2>
      <ul className="flex flex-col gap-4">
        {PRACTICE_MODES.map((mode) => (
          <li key={mode.mode} className="flex flex-col items-start gap-2">
            <p className="text-body text-muted-foreground">
              <T k={mode.intro} />
            </p>
            <Button variant="secondary" onClick={() => onStart(mode.mode)}>
              <T k={mode.name} />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The starting skeleton. Its status line lives in the screen's persistent live
 * region (see Practice), so the text changes in a region that is already in the
 * DOM rather than a new role=status appearing with its text.
 */
function StartingCard() {
  return (
    <PracticeCard>
      <SkeletonLines lines={4} />
    </PracticeCard>
  );
}

/** The Focus Set has no practisable content: one line, one way forward. */
function NothingToPractise() {
  return (
    <PracticeCard>
      <EmptyState
        compact
        message={<T k="practice.empty" />}
        action={
          <Button asChild variant="outline">
            <Link to="/settings/lists">
              <T k="practice.openLists" />
            </Link>
          </Button>
        }
      />
    </PracticeCard>
  );
}

/** itemKind as Learner-facing copy in the Interface Language, not the API's raw token. */
function humanKind(kind: string, lang: InterfaceLanguage): string {
  const keys: Record<string, "item.kanji" | "item.kana" | "focus.grammarPoint" | "item.vocabulary" | "item.phrase"> = {
    kanji: "item.kanji",
    kana: "item.kana",
    grammar: "focus.grammarPoint",
    vocabulary: "item.vocabulary",
    phrase: "item.phrase",
  };
  const key = keys[kind];
  if (key === undefined) return kind.charAt(0).toUpperCase() + kind.slice(1);
  return translatePlain(lang, key);
}

/**
 * Where a session item's detail lives, and the label that says so. THIS IS THE
 * ONE PLACE TO CHANGE when a web Dictionary Entry route exists: return it for
 * vocabulary and kanji here (today a Dictionary Entry opens from the reader's
 * Lookup, so there is no route to link to, and the Item Lists is the closest page).
 *
 * Grammar: /grammar/:grammarId takes the Grammar Catalogue point id as text (PR
 * #86's parsePointId), and the grammar itemRef is that same id, so it links as is.
 */
export function destinationForItem(
  itemKind: string,
  itemRef: string,
  lang: InterfaceLanguage = "en",
): { to: string; label: string } {
  if (itemKind === "grammar") {
    return { to: `/grammar/${encodeURIComponent(itemRef)}`, label: translatePlain(lang, "practice.destinationGrammar") };
  }
  return { to: "/settings/lists", label: translatePlain(lang, "practice.destinationLists") };
}

function PracticeResults({ practice, onAgain }: { practice: PracticeView; onAgain: () => void }) {
  const { language } = useT();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const exercises = practice.session?.exercises ?? [];
  const items = practice.results?.items ?? [];
  // Misses are indexed by position so each row quotes the exercise's own prompt
  // and the option that was right, rather than a raw cloze token.
  const again = items.map((item, index) => ({ item, index })).filter(({ item }) => !item.correct);
  const totalExercises = exercises.length;

  // Moving the focus here tells a screen reader the session is over, and leaves
  // the keyboard at the start of the results.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <PracticeCard>
      <h2 ref={headingRef} tabIndex={-1} className="text-title font-semibold text-foreground outline-none">
        <T k="practice.sessionComplete" />
      </h2>
      <p className="text-body text-muted-foreground">
        <T
          k="practice.scoreLine"
          params={{
            correct: practice.results?.correct ?? 0,
            total: practice.results?.total ?? 0,
            count: totalExercises,
            plural: pluralEn(language, totalExercises),
          }}
        />
      </p>
      {again.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="practice-needs-look">
          <h3 id="practice-needs-look" className="text-small font-semibold text-muted-foreground">
            <T k="practice.needsLook" />
          </h3>
          <ul className="flex flex-col gap-3">
            {again.map(({ item, index }) => {
              const exercise = practice.exercises[index];
              const answer = exercise?.options.find((opt) => opt.id === exercise.feedback?.correctOptionId)?.text;
              const destination = destinationForItem(item.itemKind, item.itemRef, language);
              return (
                <li
                  key={`${item.itemKind}:${item.itemRef}:${index}`}
                  className="flex items-start gap-3 border-b border-border pb-3"
                >
                  <CircleX aria-hidden="true" className="mt-1 size-5 shrink-0 text-destructive" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {answer ? (
                      <span className="text-small text-foreground">
                        <T k="practice.correctAnswer" params={{ answer }} />
                      </span>
                    ) : null}
                    {/* The link's name is its prompt and where it goes ("…。 Open
                        Grammar Point"), so a screen reader hears the destination. */}
                    <Link
                      to={destination.to}
                      className="group flex min-w-0 flex-col gap-0.5 text-primary underline-offset-4"
                    >
                      <span lang="ja" className="font-serif text-body group-hover:underline">
                        <PromptText text={exercise ? exercise.prompt : item.itemRef} />
                      </span>
                      <span className="text-small group-hover:underline">{destination.label}</span>
                    </Link>
                  </div>
                  <span className="text-caption text-muted-foreground">{humanKind(item.itemKind, language)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="text-body text-muted-foreground">
          <T k="practice.nothingToRevisit" />
        </p>
      )}
      <div>
        <Button onClick={onAgain}>
          <T k="practice.again" />
        </Button>
      </div>
    </PracticeCard>
  );
}
