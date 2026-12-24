// One Speed-Run Scene on the phone (web twin: apps/web/src/practice/SceneCard.tsx):
// the sentence with its blank, what is wanted, and a text box. The send key and
// Submit both answer; a free retry keeps the keyboard up with the text selected,
// and a finished Scene puts the keyboard away and moves focus to Continue.
// The caller keys this by exercise, so each Scene starts empty and focused.
import {
  displayPrompt,
  fillScene,
  useT,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Text, TextInput, View, type ViewInstance } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { InlineError } from "../state/states.tsx";
import { Card, PrimaryAction, SecondaryAction, SessionProgress } from "./shared.tsx";

export function SceneCard({
  practice,
  current,
  scene,
  onContinue,
  onRetry,
  onSubmit,
  onGiveUp,
}: {
  practice: PracticeView;
  current: ExerciseView;
  scene: SceneView;
  onContinue: () => void;
  onRetry: () => void;
  onSubmit: (text: string) => void;
  onGiveUp: () => void;
}) {
  const jp = useJapaneseFont();
  const { language, tp } = useT();
  const feedback = current.feedback;
  const settled = feedback !== null;
  const { pending } = practice;
  const [text, setText] = useState("");
  const blocked = settled || pending || text.trim() === "";

  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const continueRef = useRef<ViewInstance | null>(null);
  // What the retry selects, without re-running its effect on every keystroke.
  const typed = useRef("");

  useEffect(() => {
    if (!scene.retry) return;
    inputRef.current?.focus();
    inputRef.current?.setSelection?.(0, typed.current.length);
  }, [scene.retry]);

  // Only the not-settled to settled change, so a Scene that loads already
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

  const formKey = verbFormKey(scene.form);

  return (
    <View className="gap-4">
      <SessionProgress practice={practice} current={current} />
      <Card>
        {language === "en" ? (
          <Text className="text-small text-muted-foreground">{current.instruction}</Text>
        ) : (
          <T k="exercise.verb_pair" className="text-small text-muted-foreground" />
        )}
        <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
          {displayPrompt(current.prompt)}
        </Text>
        {/* The cue is English content, never translated. */}
        <Text className="text-body text-foreground">{scene.cue}</Text>
        <View className="flex-row flex-wrap items-end gap-x-2">
          {formKey ? (
            <T k={formKey} className="text-small text-muted-foreground" />
          ) : (
            <Text className="text-small text-muted-foreground">{scene.form}</Text>
          )}
          {scene.blankHasParticle ? (
            <>
              <Text accessibilityElementsHidden importantForAccessibility="no" className="text-small text-muted-foreground">
                {"·"}
              </Text>
              <T k="practice.includeParticle" className="text-small text-muted-foreground" />
            </>
          ) : null}
        </View>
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
          </View>
        )}
        {/* Always mounted, so a screen reader announces the verdict as it arrives. */}
        <View
          accessibilityLiveRegion="polite"
          role="status"
          aria-live="polite"
          className="min-h-6 flex-row items-start gap-2"
        >
          {feedback ? (
            <SceneFeedback prompt={current.prompt} feedback={feedback} />
          ) : scene.retry ? (
            <>
              <Icon name="circle-alert" size="sm" className="text-foreground" />
              <View className="min-w-0 flex-1">
                <T k="practice.checkSpelling" className="text-body font-semibold text-foreground" />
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

/**
 * The verdict in words and an icon, never colour alone. The sentence and the
 * reason arrive with the refreshed session, so they can be briefly missing.
 */
function SceneFeedback({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, verdict, givenText, answerText, partnerText, reason } = feedback;
  const tone = correct ? "text-success" : "text-destructive";
  const lineClass = `text-body font-semibold ${tone}`;

  let line;
  if (correct) line = <T k="practice.correct" className={lineClass} />;
  else if (verdict === "partner") line = <T k="practice.partnerVerb" className={lineClass} />;
  else if (answerText === undefined) line = <T k="practice.notQuite" className={lineClass} />;
  else
    // No typed text means the Learner asked to see the answer.
    line = (
      <T
        k={givenText === undefined ? "practice.correctAnswer" : "practice.notQuiteAnswer"}
        params={{ answer: answerText }}
        className={lineClass}
      />
    );

  return (
    <>
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        {line}
        {answerText === undefined ? null : (
          <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
            {fillScene(prompt, answerText)}
          </Text>
        )}
        {verdict === "partner" && answerText !== undefined && partnerText !== undefined ? (
          <T
            k="practice.bothForms"
            params={{ answer: answerText, partner: partnerText }}
            className="text-small text-foreground"
          />
        ) : null}
        {correct || !reason ? null : <Text className="text-small text-muted-foreground">{reason}</Text>}
      </View>
    </>
  );
}
