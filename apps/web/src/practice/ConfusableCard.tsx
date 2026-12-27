// One Synonym Showdown or Meanwhile sentence: its blank and cue over three expressions to
// pick from (ChoiceCard.tsx holds the keys).
import {
  answerVerdictLine,
  fillBlank,
  type AnswerFeedback,
  type ConfusableView,
  type ExerciseView,
  type PracticeView,
} from "@vjt/core";

import { ChoiceCard } from "./ChoiceCard.tsx";
import { PromptText, VerdictBlock } from "./shared.tsx";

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
  const { prompt, feedback } = choice.current;
  return (
    <ChoiceCard
      {...choice}
      prompt={
        <>
          <p lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={prompt} />
          </p>
          <p lang="en" className="text-body text-foreground">
            {sentence.cue}
          </p>
        </>
      }
      verdict={feedback ? <Verdict prompt={prompt} feedback={feedback} /> : undefined}
    />
  );
}

/** The verdict, the full sentence and the reason, right or wrong. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, chosenOptionId, answerText, reason } = feedback;
  return (
    <VerdictBlock
      icon={false}
      correct={correct}
      // A picked option counts as a given answer.
      line={answerVerdictLine({ correct, answerText, givenText: chosenOptionId })}
    >
      {answerText === undefined ? null : (
        <span lang="ja" className="font-serif text-body text-foreground">
          {fillBlank(prompt, answerText)}
        </span>
      )}
      {reason === undefined ? null : (
        <span lang="en" className="text-small text-muted-foreground">
          {reason}
        </span>
      )}
    </VerdictBlock>
  );
}
