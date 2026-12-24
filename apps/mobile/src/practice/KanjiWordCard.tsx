// One Kanji Detective word on the phone (web twin:
// apps/web/src/practice/KanjiWordCard.tsx): its reading is typed, then its
// meaning picked. Show answer ends at the reading step.
import {
  readingVerdictLine,
  useT,
  type AnswerFeedback,
  type ExerciseView,
  type KanjiWordView,
  type PracticeView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { ChoiceCard } from "./ChoiceCard.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

export function KanjiWordCard({
  practice,
  current,
  word,
  onAnswer,
  ...actions
}: TypedActions & {
  practice: PracticeView;
  current: ExerciseView;
  word: KanjiWordView;
  onAnswer: (exerciseId: string, optionId: string) => void;
}) {
  const jp = useJapaneseFont();
  const { language } = useT();
  const feedback = current.feedback;
  const written = (
    <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
      {current.prompt}
    </Text>
  );

  if (word.step === "meaning") {
    return (
      <ChoiceCard
        practice={practice}
        current={current}
        onContinue={actions.onContinue}
        onRetry={actions.onRetry}
        onAnswer={onAnswer}
        prompt={
          <View className="gap-3">
            {word.reading === undefined ? null : (
              <ReadingLine reading={word.reading} correct={word.readingCorrect === true} />
            )}
            {written}
          </View>
        }
        verdict={feedback ? <WordVerdict feedback={feedback} /> : undefined}
      />
    );
  }

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={word.retry}
      prompt={
        <>
          {language === "en" ? (
            <Text className="text-small text-muted-foreground">{current.instruction}</Text>
          ) : (
            <T k="exercise.kanji_word" className="text-small text-muted-foreground" />
          )}
          {written}
        </>
      }
      verdict={feedback ? <WordVerdict feedback={feedback} /> : null}
    />
  );
}

/** Whether the typed reading was right, in words and an icon. */
function ReadingLine({ reading, correct }: { reading: string; correct: boolean }) {
  const tone = correct ? "text-success" : "text-destructive";
  return (
    <View className="flex-row items-start gap-2">
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1">
        <T {...readingVerdictLine(reading, correct)} className={`text-body font-semibold ${tone}`} />
      </View>
    </View>
  );
}

/** The verdict, the reading and the meaning. */
function WordVerdict({ feedback }: { feedback: AnswerFeedback }) {
  const { correct, answerText, meaning } = feedback;
  const tone = correct ? "text-success" : "text-destructive";
  return (
    <View className="flex-row items-start gap-2">
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-1">
        <T k={correct ? "practice.correct" : "practice.notQuite"} className={`text-body font-semibold ${tone}`} />
        {answerText === undefined ? null : (
          <T k="practice.reading" params={{ reading: answerText }} className="text-body text-foreground" />
        )}
        {meaning === undefined ? null : (
          <T k="practice.meaning" params={{ meaning }} className="text-body text-foreground" />
        )}
      </View>
    </View>
  );
}
