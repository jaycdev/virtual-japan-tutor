// One Speed-Run Scene on the phone (web twin: apps/web/src/practice/SceneCard.tsx):
// the sentence with its blank, what is wanted, and a text box (TypedCard.tsx).
import {
  displayPrompt,
  fillScene,
  sceneVerdictLine,
  useT,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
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
  const { language } = useT();

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={scene.retry}
      prompt={
        <>
          {language === "en" ? (
            <Text className="text-small text-muted-foreground">{current.instruction}</Text>
          ) : (
            <T k="exercise.verb_pair" className="text-small text-muted-foreground" />
          )}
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
      verdict={current.feedback ? <SceneFeedback prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/**
 * The verdict in words and an icon, never colour alone. The sentence and the
 * reason arrive with the refreshed session, so they can be briefly missing.
 */
function SceneFeedback({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const jp = useJapaneseFont();
  const { correct, verdict, answerText, partnerText, reason } = feedback;
  const tone = correct ? "text-success" : "text-destructive";
  const lineClass = `text-body font-semibold ${tone}`;

  return (
    <>
      <Icon name={correct ? "circle-check" : "circle-x"} size="sm" className={tone} />
      <View className="min-w-0 flex-1 gap-2">
        <T {...sceneVerdictLine(feedback)} className={lineClass} />
        {answerText === undefined ? null : (
          <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
            {fillScene(prompt, answerText)}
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
      </View>
    </>
  );
}
