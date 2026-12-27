// One Synonym Showdown or Meanwhile sentence on the phone (web twin:
// apps/web/src/practice/ConfusableCard.tsx).
import {
  answerVerdictLine,
  displayPrompt,
  fillBlank,
  type AnswerFeedback,
  type ConfusableView,
  type ExerciseView,
  type PracticeView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { VerdictBlock } from "./shared.tsx";
import { ChoiceCard } from "./ChoiceCard.tsx";

export function ConfusableCard({
  sentence,
  ...choice
}: {
  practice: PracticeView;
  current: ExerciseView;
  sentence: ConfusableView;
  onContinue: () => void;
  onRetry: () => void;
  onAnswer: (exerciseId: string, optionId: string) => void;
}) {
  const jp = useJapaneseFont();
  const { prompt, feedback } = choice.current;
  return (
    <ChoiceCard
      {...choice}
      prompt={
        <View className="gap-3">
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(prompt)}
          </Text>
          <Text className="text-body text-foreground">{sentence.cue}</Text>
        </View>
      }
      verdict={feedback ? <Verdict prompt={prompt} feedback={feedback} /> : undefined}
    />
  );
}

/** The verdict, the full sentence and the reason, right or wrong. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, chosenOptionId, answerText, reason } = feedback;
  return (
    <View className="flex-row items-start gap-2">
      <VerdictBlock
        correct={correct}
        // A picked option counts as a given answer.
        line={answerVerdictLine({ correct, answerText, givenText: chosenOptionId })}
      >
        {answerText === undefined ? null : (
          <Text testID="practice-prompt" className={`text-body text-foreground ${jp.regular}`}>
            {fillBlank(prompt, answerText)}
          </Text>
        )}
        {reason === undefined ? null : <Text className="text-small text-muted-foreground">{reason}</Text>}
      </VerdictBlock>
    </View>
  );
}
