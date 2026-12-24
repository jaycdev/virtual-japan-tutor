// One Mined Sentence Recall word: the sentence with its blank, its Source, a cue
// and a text box (TypedCard.tsx holds the keys).
import {
  answerVerdictLine,
  fillBlank,
  type AnswerFeedback,
  type ExerciseView,
  type MinedView,
  type PracticeView,
} from "@vjt/core";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { Instruction, PromptText, VerdictBlock } from "./shared.tsx";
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
  const promptId = useId();
  const cueId = useId();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={mined.retry}
      describedBy={`${promptId} ${cueId}`}
      prompt={
        <>
          <Instruction current={current} />
          <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={current.prompt} />
          </p>
          {mined.source === undefined ? null : (
            <p className="text-caption text-muted-foreground">
              <T k="practice.minedSource" params={{ source: mined.source }} />
            </p>
          )}
          {/* The cue is English content, never translated. */}
          <p id={cueId} lang="en" className="text-body text-foreground">
            {mined.cue}
          </p>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence and the word's meaning. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, answerText, meaning } = feedback;
  return (
    <VerdictBlock correct={correct} line={answerVerdictLine(feedback)}>
      {answerText === undefined ? null : (
        <span lang="ja" className="font-serif text-body text-foreground">
          {fillBlank(prompt, answerText)}
        </span>
      )}
      {meaning ? (
        <span className="text-small text-muted-foreground">
          <T k="practice.meaning" params={{ meaning }} />
        </span>
      ) : null}
    </VerdictBlock>
  );
}
