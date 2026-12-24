// One Mined Sentence Recall word: the sentence with its blank, its Source, a cue
// and a text box (TypedCard.tsx holds the keys).
import {
  fillScene,
  sceneVerdictLine,
  type AnswerFeedback,
  type ExerciseView,
  type MinedView,
  type PracticeView,
} from "@vjt/core";
import { CircleCheck, CircleX } from "lucide-react";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { cn } from "@/lib/utils";
import { PromptText } from "./shared.tsx";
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
          <p className="text-small text-muted-foreground">
            <T k="exercise.mined_word" />
          </p>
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
  const Icon = correct ? CircleCheck : CircleX;
  const tone = correct ? "text-success" : "text-destructive";

  return (
    <>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", tone)} />
      <div className="flex min-w-0 flex-col gap-2">
        <span className={cn("text-body font-semibold", tone)}>
          <T {...sceneVerdictLine(feedback)} />
        </span>
        {answerText === undefined ? null : (
          <span lang="ja" className="font-serif text-body text-foreground">
            {fillScene(prompt, answerText)}
          </span>
        )}
        {meaning ? (
          <span className="text-small text-muted-foreground">
            <T k="practice.meaning" params={{ meaning }} />
          </span>
        ) : null}
      </div>
    </>
  );
}
