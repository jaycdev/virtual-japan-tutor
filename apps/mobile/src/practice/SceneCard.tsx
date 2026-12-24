// One Speed-Run Scene on the phone (web twin: apps/web/src/practice/SceneCard.tsx):
// the sentence with its blank, what is wanted, and a text box (TypedCard.tsx).
import {
  answerVerdictLine,
  displayPrompt,
  fillBlank,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { Instruction, VerdictBlock } from "./shared.tsx";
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
  const jp = useJapaneseFont();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={scene.retry}
      prompt={
        <>
          <Instruction current={current} />
          <Text testID="practice-prompt" className={`text-display text-foreground ${jp.regular}`}>
            {displayPrompt(current.prompt)}
          </Text>
          {/* The cue is English content, never translated. */}
          <Text className="text-body text-foreground">{scene.cue}</Text>
          <View className="flex-row flex-wrap items-end gap-x-2">
            <T k={verbFormKey(scene.form)} className="text-small text-muted-foreground" />
            {scene.blankHasParticle ? (
              <>
                <Text accessibilityElementsHidden importantForAccessibility="no" className="text-small text-muted-foreground">
                  {"·"}
                </Text>
                <T k="practice.includeParticle" className="text-small text-muted-foreground" />
              </>
            ) : null}
          </View>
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
  const jp = useJapaneseFont();
  const { correct, verdict, answerText, partnerText, reason } = feedback;
  return (
    <VerdictBlock correct={correct} line={answerVerdictLine(feedback)}>
      {answerText === undefined ? null : (
        <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
          {fillBlank(prompt, answerText)}
        </Text>
      )}
      {verdict === "partner" && answerText !== undefined && partnerText !== undefined ? (
        <T
          k="practice.bothForms"
          params={{ answer: answerText, partner: partnerText }}
          className="text-small text-foreground"
        />
      ) : null}
      {correct || !reason ? null : <Text className="text-small text-muted-foreground">{reason}</Text>}
    </VerdictBlock>
  );
}
