// One Particle Sprint sentence on the phone (web twin:
// apps/web/src/practice/ParticleCard.tsx).
import {
  displayPrompt,
  fillScene,
  sceneVerdictLine,
  type AnswerFeedback,
  type ExerciseView,
  type ParticleView,
  type PracticeView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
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
          <T k="exercise.particle" className="text-small text-muted-foreground" />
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
  const tone = correct ? "text-success" : "text-destructive";

  return (
    <>
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        <T {...sceneVerdictLine(feedback)} className={`text-body font-semibold ${tone}`} />
        {answerText === undefined ? null : (
          <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
            {fillScene(prompt, answerText)}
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
      </View>
    </>
  );
}
