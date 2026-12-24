// One Mined Sentence Recall word on the phone (web twin:
// apps/web/src/practice/MinedCard.tsx).
import {
  displayPrompt,
  fillScene,
  sceneVerdictLine,
  type AnswerFeedback,
  type ExerciseView,
  type MinedView,
  type PracticeView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

export function MinedCard({
  practice,
  current,
  mined,
  ...actions
}: TypedActions & {
  practice: PracticeView;
  current: ExerciseView;
  mined: MinedView;
}) {
  const jp = useJapaneseFont();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={mined.retry}
      prompt={
        <>
          <T k="exercise.mined_word" className="text-small text-muted-foreground" />
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(current.prompt)}
          </Text>
          {mined.source === undefined ? null : (
            <T k="practice.minedSource" params={{ source: mined.source }} className="text-caption text-muted-foreground" />
          )}
          {/* The cue is English content, never translated. */}
          <Text className="text-body text-foreground">{mined.cue}</Text>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence and the word's meaning. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, answerText, meaning } = feedback;
  const tone = correct ? "text-success" : "text-destructive";

  return (
    <>
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        <T {...sceneVerdictLine(feedback)} className={`text-body font-semibold ${tone}`} />
        {answerText === undefined ? null : (
          <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
            {fillScene(prompt, answerText)}
          </Text>
        )}
        {meaning ? (
          <T k="practice.meaning" params={{ meaning }} className="text-small text-muted-foreground" />
        ) : null}
      </View>
    </>
  );
}
