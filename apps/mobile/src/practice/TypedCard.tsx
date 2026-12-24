// One Exercise answered by typing, on the phone (web twin:
// apps/web/src/practice/TypedCard.tsx). The send key and Submit both answer; a
// free retry keeps the keyboard up with the text selected, and a finished
// exercise puts the keyboard away and moves focus to Continue. The caller keys
// this by exercise, so each one starts empty and focused.
import { useT, type ExerciseView, type PracticeView } from "@vjt/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Keyboard, TextInput, View, type ViewInstance } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { InlineError } from "../state/states.tsx";
import { Card, PrimaryAction, SecondaryAction, SessionProgress } from "./shared.tsx";

/** What a screen does for a typed card. */
export interface TypedActions {
  onContinue: () => void;
  onRetry: () => void;
  onSubmit: (text: string) => void;
  onGiveUp: () => void;
}

export function TypedCard({
  practice,
  current,
  retry,
  alsoFits = false,
  prompt,
  verdict,
  onContinue,
  onRetry,
  onSubmit,
  onGiveUp,
  onSkip,
}: TypedActions & {
  /** Adds a Skip button (Listening Dictation). */
  onSkip?: () => void;
  practice: PracticeView;
  current: ExerciseView;
  /** The free retry is used and the answer is still open. */
  retry: boolean;
  /** The last answer could fit but isn't wanted (Particle Sprint). */
  alsoFits?: boolean;
  prompt: ReactNode;
  /** Shown once the exercise is finished. */
  verdict: ReactNode;
}) {
  const jp = useJapaneseFont();
  const { tp } = useT();
  const settled = current.feedback !== null;
  const { pending } = practice;
  const [text, setText] = useState("");
  const blocked = settled || pending || text.trim() === "";

  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const continueRef = useRef<ViewInstance | null>(null);
  // What the retry selects, without re-running its effect on every keystroke.
  const typed = useRef("");

  useEffect(() => {
    if (!retry && !alsoFits) return;
    inputRef.current?.focus();
    inputRef.current?.setSelection?.(0, typed.current.length);
  }, [retry, alsoFits]);

  // Only the not-settled to settled change, so an exercise that loads already
  // answered does not take focus.
  const wasSettled = useRef(settled);
  useEffect(() => {
    if (settled && !wasSettled.current) {
      Keyboard.dismiss();
      continueRef.current?.focus();
    }
    wasSettled.current = settled;
  }, [settled]);

  const submit = () => {
    if (!blocked) onSubmit(text);
  };

  return (
    <View className="gap-4">
      <SessionProgress practice={practice} current={current} />
      <Card>
        {prompt}
        <View className="gap-1.5">
          <T k="practice.answerLabel" className="text-small text-muted-foreground" />
          <TextInput
            ref={inputRef}
            accessibilityLabel={tp("practice.answerLabel")}
            className={`min-h-11 rounded-lg border border-input bg-background px-3 text-body text-foreground ${jp.regular}`}
            value={text}
            // Stays editable while the answer is in flight, so the keyboard
            // stays up for a retry; typing then is ignored.
            onChangeText={(next) => {
              if (pending) return;
              typed.current = next;
              setText(next);
            }}
            editable={!settled}
            autoFocus={!settled}
            autoCorrect={false}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            maxLength={100}
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={submit}
          />
        </View>
        {settled ? null : (
          <View className="gap-2">
            <PrimaryAction
              label={<T k="practice.submit" className="text-body font-semibold text-primary-foreground" />}
              accessibilityLabel={tp("practice.submit")}
              disabled={blocked}
              onPress={submit}
            />
            <SecondaryAction
              label={<T k="practice.showAnswer" className="text-body font-semibold text-secondary-foreground" />}
              accessibilityLabel={tp("practice.showAnswer")}
              disabled={pending}
              onPress={onGiveUp}
            />
            {onSkip ? (
              <SecondaryAction
                label={<T k="practice.skip" className="text-body font-semibold text-secondary-foreground" />}
                accessibilityLabel={tp("practice.skip")}
                disabled={pending}
                onPress={onSkip}
              />
            ) : null}
          </View>
        )}
        {/* Always mounted, so a screen reader announces the verdict as it arrives. */}
        <View
          accessibilityLiveRegion="polite"
          role="status"
          aria-live="polite"
          className="min-h-6 flex-row items-start gap-2"
        >
          {settled ? (
            verdict
          ) : retry || alsoFits ? (
            <>
              <Icon name="circle-alert" size="sm" className="text-foreground" />
              <View className="min-w-0 flex-1">
                <T
                  k={alsoFits ? "practice.particleAlsoFits" : "practice.checkSpelling"}
                  className="text-body font-semibold text-foreground"
                />
              </View>
            </>
          ) : null}
        </View>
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
