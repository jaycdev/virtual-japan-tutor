// One Particle Sprint sentence on the phone (web twin:
// apps/web/src/practice/ParticleCard.tsx).
import {
  answerVerdictLine,
  displayPrompt,
  fillBlank,
  type AnswerFeedback,
  type ExerciseView,
  type ParticleView,
  type PracticeView,
} from "@vjt/core";
import { Text } from "react-native";

import { T } from "../components/Text.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { Instruction, VerdictBlock } from "./shared.tsx";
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
  const jp = useJapaneseFont();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={particle.retry}
      alsoFits={particle.alsoFits}
      prompt={
        <>
          <Instruction current={current} />
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(current.prompt)}
          </Text>
          {/* The cue is English content, never translated. */}
          <Text className="text-body text-foreground">{particle.cue}</Text>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence, the reason and the other accepted particles. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, answerText, reason, otherAnswers } = feedback;
  return (
    <VerdictBlock correct={correct} line={answerVerdictLine(feedback)}>
      {answerText === undefined ? null : (
        <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
          {fillBlank(prompt, answerText)}
        </Text>
      )}
      {reason ? <Text className="text-small text-muted-foreground">{reason}</Text> : null}
      {otherAnswers ? (
        <T
          k="practice.particleOthers"
          params={{ particles: otherAnswers.join("、") }}
          className="text-small text-muted-foreground"
        />
      ) : null}
    </VerdictBlock>
  );
}
