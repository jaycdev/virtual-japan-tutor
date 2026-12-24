// One Exercise answered by picking an option, on the phone (web twin:
// apps/web/src/practice/ChoiceCard.tsx).
import {
  displayPrompt,
  exerciseInstructionKey,
  useT,
  type ExerciseView,
  type PracticeView,
  type StringKey,
  type TranslateParams,
} from "@vjt/core";
import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, Text, View, type ViewInstance } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { InlineError } from "../state/states.tsx";
import { Card, PrimaryAction, SessionProgress } from "./shared.tsx";

export function ChoiceCard({
  practice,
  current,
  onContinue,
  onRetry,
  onAnswer,
  prompt,
  verdict,
}: {
  practice: PracticeView;
  current: ExerciseView;
  onContinue: () => void;
  onRetry: () => void;
  onAnswer: (exerciseId: string, optionId: string) => void;
  /** Replaces the prompt line. */
  prompt?: ReactNode;
  /** Replaces the feedback line once answered. */
  verdict?: ReactNode;
}) {
  const jp = useJapaneseFont();
  const { language, tp } = useT();
  const feedback = current.feedback;
  // English keeps the server's own instruction sentence; a known kind gets its
  // table entry in the other languages (issue #125).
  const instructionKey = language === "en" ? null : exerciseInstructionKey(current.kind, current.kanji?.step);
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
        {prompt ?? (
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(current.prompt)}
          </Text>
        )}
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
            {verdict ?? (
              <>
                <Icon
                  name={feedback.correct ? "circle-check" : "circle-x"}
                  size="sm"
                  className={feedback.correct ? "text-success" : "text-destructive"}
                />
                <T
                  {...feedbackEntry(current, feedback)}
                  className={`text-body font-semibold ${feedback.correct ? "text-success" : "text-destructive"}`}
                />
              </>
            )}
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
