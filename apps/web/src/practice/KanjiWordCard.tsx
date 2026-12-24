// One Kanji Detective word: its reading is typed, then its meaning picked.
// Show answer ends at the reading step, so that step also shows a verdict.
import {
  readingVerdictLine,
  useT,
  type AnswerFeedback,
  type ExerciseView,
  type KanjiWordView,
  type PracticeView,
} from "@vjt/core";
import { CircleCheck, CircleX } from "lucide-react";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { cn } from "@/lib/utils";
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
  const { language } = useT();
  const promptId = useId();
  const feedback = current.feedback;
  const written = (
    <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
      {current.prompt}
    </p>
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
          <>
            {word.reading === undefined ? null : (
              <ReadingLine reading={word.reading} correct={word.readingCorrect === true} />
            )}
            {written}
          </>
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
      describedBy={promptId}
      prompt={
        <>
          <p className="text-small text-muted-foreground">
            {language === "en" ? current.instruction : <T k="exercise.kanji_word" />}
          </p>
          {written}
        </>
      }
      verdict={
        feedback ? (
          <>
            <CircleX aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
            <WordVerdict feedback={feedback} />
          </>
        ) : null
      }
    />
  );
}

/** Whether the typed reading was right, in words and an icon. */
function ReadingLine({ reading, correct }: { reading: string; correct: boolean }) {
  const Icon = correct ? CircleCheck : CircleX;
  const tone = correct ? "text-success" : "text-destructive";
  return (
    <p className={cn("flex items-start gap-2 text-body font-semibold", tone)}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <span>
        <T {...readingVerdictLine(reading, correct)} />
      </span>
    </p>
  );
}

/** The verdict, the reading and the meaning. */
function WordVerdict({ feedback }: { feedback: AnswerFeedback }) {
  const { correct, answerText, meaning } = feedback;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className={cn("text-body font-semibold", correct ? "text-success" : "text-destructive")}>
        <T k={correct ? "practice.correct" : "practice.notQuite"} />
      </span>
      {answerText === undefined ? null : (
        <span className="text-body text-foreground">
          <T k="practice.reading" params={{ reading: answerText }} />
        </span>
      )}
      {meaning === undefined ? null : (
        <span className="text-body text-foreground">
          <T k="practice.meaning" params={{ meaning }} />
        </span>
      )}
    </div>
  );
}
