// One Particle Sprint sentence: the blank, the English meaning and a text box
// (TypedCard.tsx holds the keys).
import {
  answerVerdictLine,
  fillBlank,
  type AnswerFeedback,
  type ExerciseView,
  type ParticleView,
  type PracticeView,
} from "@vjt/core";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { Instruction, PromptText, VerdictBlock } from "./shared.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

export function ParticleCard({
  practice,
  current,
  particle,
  ...actions
}: TypedActions & {
  practice: PracticeView;
  current: ExerciseView;
  particle: ParticleView;
}) {
  const promptId = useId();
  const cueId = useId();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={particle.retry}
      alsoFits={particle.alsoFits}
      describedBy={`${promptId} ${cueId}`}
      prompt={
        <>
          <Instruction current={current} />
          <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={current.prompt} />
          </p>
          {/* The cue is English content, never translated. */}
          <p id={cueId} lang="en" className="text-body text-foreground">
            {particle.cue}
          </p>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence, the reason and the other accepted particles. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, answerText, reason, otherAnswers } = feedback;
  return (
    <VerdictBlock correct={correct} line={answerVerdictLine(feedback)}>
      {answerText === undefined ? null : (
        <span lang="ja" className="font-serif text-body text-foreground">
          {fillBlank(prompt, answerText)}
        </span>
      )}
      {reason ? (
        <span lang="en" className="text-small text-muted-foreground">
          {reason}
        </span>
      ) : null}
      {otherAnswers ? (
        <span className="text-small text-muted-foreground">
          <T k="practice.particleOthers" params={{ particles: otherAnswers.join("、") }} />
        </span>
      ) : null}
    </VerdictBlock>
  );
}
