// One Speed-Run Scene: the sentence with its blank, what is wanted, and a text
// box (TypedCard.tsx holds the keys).
import {
  fillScene,
  sceneVerdictLine,
  useT,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { CircleCheck, CircleX } from "lucide-react";
import { useId } from "react";

import { T } from "@/components/Text.tsx";
import { cn } from "@/lib/utils";
import { PromptText } from "./shared.tsx";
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
  const { language } = useT();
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
          <p className="text-small text-muted-foreground">
            {language === "en" ? current.instruction : <T k="exercise.verb_pair" />}
          </p>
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
      verdict={current.feedback ? <SceneFeedback prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/**
 * The verdict in words and an icon, never colour alone. The sentence and the
 * reason arrive with the refreshed session, so they can be briefly missing.
 */
function SceneFeedback({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, verdict, answerText, partnerText, reason } = feedback;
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
      </div>
    </>
  );
}
