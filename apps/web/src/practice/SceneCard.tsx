// One Speed-Run Scene: the sentence with its blank, what is wanted, and a text
// box (TypedCard.tsx holds the keys).
import {
  answerVerdictLine,
  fillBlank,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { Instruction, PromptText, VerdictBlock } from "./shared.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

export function SceneCard({
  practice,
  current,
  scene,
  ...actions
}: TypedActions & {
  practice: PracticeView;
  current: ExerciseView;
  scene: SceneView;
}) {
  const promptId = useId();
  const cueId = useId();
  const formId = useId();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={scene.retry}
      describedBy={`${promptId} ${cueId} ${formId}`}
      prompt={
        <>
          <Instruction current={current} />
          <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={current.prompt} />
          </p>
          <p id={cueId} lang="en" className="text-body text-foreground">
            {scene.cue}
          </p>
          <p id={formId} className="flex flex-wrap gap-x-2 text-small text-muted-foreground">
            <span>
              <T k={verbFormKey(scene.form)} />
            </span>
            {scene.blankHasParticle ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <T k="practice.includeParticle" />
                </span>
              </>
            ) : null}
          </p>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/**
 * The verdict in words and an icon, never colour alone. The sentence and the
 * reason arrive with the refreshed session, so they can be briefly missing.
 */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, verdict, answerText, partnerText, reason } = feedback;
  return (
    <VerdictBlock correct={correct} line={answerVerdictLine(feedback)}>
      {answerText === undefined ? null : (
        <span lang="ja" className="font-serif text-body text-foreground">
          {fillBlank(prompt, answerText)}
        </span>
      )}
      {verdict === "partner" && answerText !== undefined && partnerText !== undefined ? (
        <span className="text-small text-foreground">
          <T k="practice.bothForms" params={{ answer: answerText, partner: partnerText }} />
        </span>
      ) : null}
      {correct || !reason ? null : (
        <span lang="en" className="text-small text-muted-foreground">
          {reason}
        </span>
      )}
    </VerdictBlock>
  );
}
