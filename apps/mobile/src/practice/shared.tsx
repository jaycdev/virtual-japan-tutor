// Pieces the Practice cards share: the card shape, the actions and the progress line.
import {
  exerciseInstructionKey,
  pluralEn,
  useT,
  type ExerciseView,
  type PracticeView,
  type StringKey,
  type TranslateParams,
} from "@vjt/core";
import type { ReactNode, Ref } from "react";
import { Pressable, Text, View, type ViewInstance } from "react-native";

import { Labeled, T } from "../components/Text.tsx";
import { Card as UiCard } from "../components/ui/Card.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { ProgressBar } from "../state/states.tsx";

/** Card shell shared by the start, exercise and results states (plan 4.3):
 *  the ui Card itself, with the states' shared test handle. */
export function Card({ children }: { children: ReactNode }) {
  return <UiCard testID="practice-card">{children}</UiCard>;
}

/**
 * What to do, over an exercise. English keeps the server's own sentence;
 * Japanese renders the table entry through <T> so it carries furigana.
 */
export function Instruction({ current }: { current: ExerciseView }) {
  const { language } = useT();
  const key = language === "en" ? null : exerciseInstructionKey(current.kind, current.kanji?.step);
  return key === null ? (
    <Text className="text-small text-muted-foreground">{current.instruction}</Text>
  ) : (
    <T k={key} className="text-small text-muted-foreground" />
  );
}

/** A finished exercise's verdict line, in words and an icon, over what it adds. */
export function VerdictBlock({
  correct,
  skipped = false,
  line,
  children,
}: {
  correct: boolean;
  skipped?: boolean;
  line: { k: StringKey; params?: TranslateParams };
  children: ReactNode;
}) {
  const tone = skipped ? "text-foreground" : correct ? "text-success" : "text-destructive";
  return (
    <>
      <Icon name={skipped ? "circle-alert" : correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        <T {...line} className={`text-body font-semibold ${tone}`} />
        {children}
      </View>
    </>
  );
}

/** "Exercise 3 of 15" and the bar above it. */
export function SessionProgress({ practice, current }: { practice: PracticeView; current: ExerciseView }) {
  const { language } = useT();
  const answeredCount = practice.exercises.filter((ex) => ex.answered).length;
  const skipped = practice.session?.skipped ?? 0;
  // The label names the exercise on screen, not "one past the answered count":
  // the card keeps showing an answered exercise while its feedback is up, and
  // the count-based label read "Exercise 2 of 2" over Exercise 1's feedback
  // (#46 review B1).
  const position = practice.exercises.findIndex((ex) => ex.id === current.id) + 1;
  return (
    <ProgressBar
      value={practice.target ? answeredCount / practice.target : 0}
      label={
        <View className="flex-row flex-wrap">
          <T
            k="practice.exerciseOf"
            params={{ n: Math.max(1, position), total: practice.target }}
            className="text-caption text-muted-foreground"
          />
          {skipped > 0 ? (
            <T
              k="practice.skipped"
              params={{ count: skipped, plural: pluralEn(language, skipped) }}
              className="ml-1 text-caption text-muted-foreground"
            />
          ) : null}
        </View>
      }
    />
  );
}

interface ActionProps {
  label: ReactNode;
  /** Buttons label themselves from `label`; a table-backed label needs this one. */
  accessibilityLabel?: string;
  icon?: "chevron-right";
  onPress: () => void;
  disabled?: boolean;
  /** Lets a caller focus this control when it appears (S5). */
  innerRef?: Ref<ViewInstance>;
}

/** The one filled action style on this screen (plan 2.5: 8 px radius, 44 px tall). */
export function PrimaryAction(props: ActionProps) {
  return <Action {...props} tone="bg-primary" text="text-primary-foreground" />;
}

/** The quieter action beside a primary one. */
export function SecondaryAction(props: ActionProps) {
  return <Action {...props} tone="bg-secondary" text="text-secondary-foreground" />;
}

function Action({
  label,
  accessibilityLabel,
  icon,
  onPress,
  disabled = false,
  innerRef,
  tone,
  text,
}: ActionProps & { tone: string; text: string }) {
  return (
    <Pressable
      ref={innerRef}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (typeof label === "string" ? label : undefined)}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-11 flex-row items-center justify-center gap-2 self-stretch rounded-md px-4 active:opacity-80 ${tone}${disabled ? " opacity-50" : ""}`}
    >
      {typeof label === "string" ? (
        <Text className={`text-body font-semibold ${text}`}>{label}</Text>
      ) : (
        // The button's name is the explicit accessibilityLabel; the drawn
        // line hides so the sentence is not announced twice.
        accessibilityLabel !== undefined ? <Labeled>{label}</Labeled> : label
      )}
      {icon ? <Icon name={icon} size="sm" className={text} /> : null}
    </Pressable>
  );
}
