// One Listening Dictation sentence on the phone (web twin:
// apps/web/src/practice/DictationCard.tsx): its audio, the text with a word
// blanked and a text box (TypedCard.tsx). This card stays mounted from one
// sentence to the next, so the next clip can be fetched ahead; only the typed
// card under it is keyed by exercise.
import type { ApiClient } from "@vjt/api-client";
import {
  dictationVerdictLine,
  displayPrompt,
  fillScene,
  useDictationAudio,
  useT,
  type AnswerFeedback,
  type DictationView,
  type ExerciseView,
  type PracticeView,
  type ReadAloudPlayer,
} from "@vjt/core";
import { useEffect } from "react";
import { AppState, Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { createExpoAudioPlayer } from "../reader/audioPlayer.ts";
import { SecondaryAction } from "./shared.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

export function DictationCard({
  client,
  practice,
  current,
  dictation,
  active = true,
  createPlayer = createExpoAudioPlayer,
  ...actions
}: TypedActions & {
  onSkip: () => void;
  client: ApiClient;
  practice: PracticeView;
  current: ExerciseView;
  dictation: DictationView;
  /** False while the screen is not focused: the audio stops. */
  active?: boolean;
  createPlayer?: () => ReadAloudPlayer;
}) {
  const jp = useJapaneseFont();
  const { tp } = useT();
  const next = practice.exercises[practice.exercises.findIndex((ex) => ex.id === current.id) + 1]?.dictation ?? null;
  const audio = useDictationAudio({ client, current: dictation, next, createPlayer });
  const { stop } = audio;

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") stop();
    });
    return () => sub.remove();
  }, [stop]);
  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  return (
    <TypedCard
      key={current.id}
      {...actions}
      practice={practice}
      current={current}
      retry={dictation.retry}
      prompt={
        <>
          <T k="exercise.dictation" className="text-small text-muted-foreground" />
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(current.prompt)}
          </Text>
          <View className="gap-2">
            <SecondaryAction
              label={<T k="practice.playAgain" className="text-body font-semibold text-secondary-foreground" />}
              accessibilityLabel={tp("practice.playAgain")}
              onPress={audio.play}
            />
            <SecondaryAction
              label={<T k="practice.playSlower" className="text-body font-semibold text-secondary-foreground" />}
              accessibilityLabel={tp("practice.playSlower")}
              onPress={audio.playSlowly}
            />
          </View>
          {/* Always mounted, so a screen reader announces a failed clip. */}
          <View accessibilityLiveRegion="polite" aria-live="polite">
            {audio.problem !== null ? (
              <Text className="text-small text-foreground">{audio.problem}</Text>
            ) : audio.loading ? (
              <T k="practice.audioLoading" className="text-small text-muted-foreground" />
            ) : null}
          </View>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence and its translation. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, skipped, answerText, translation } = feedback;
  const tone = skipped ? "text-foreground" : correct ? "text-success" : "text-destructive";

  return (
    <>
      <Icon name={skipped ? "circle-alert" : correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        <T {...dictationVerdictLine(feedback)} className={`text-body font-semibold ${tone}`} />
        {answerText === undefined ? null : (
          <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
            {fillScene(prompt, answerText)}
          </Text>
        )}
        {/* The translation is English content, never translated. */}
        {translation === undefined ? null : <Text className="text-small text-muted-foreground">{translation}</Text>}
      </View>
    </>
  );
}
