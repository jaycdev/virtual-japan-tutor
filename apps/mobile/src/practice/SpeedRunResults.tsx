// The end of a Speed-Run: score, time, longest streak and the missed Verb Pairs.
// Time and streak are worked out on this device and not saved.
import { displayPrompt, fillScene, formatRunTime, longestStreak, useT, type PracticeView } from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { Card, PrimaryAction } from "./shared.tsx";

export function SpeedRunResults({ practice, onAgain }: { practice: PracticeView; onAgain: () => void }) {
  const jp = useJapaneseFont();
  const { tp } = useT();
  const missed = practice.exercises.filter((ex) => !ex.feedback?.correct);

  return (
    <Card>
      <T k="practice.speedRunComplete" accessibilityRole="header" className="text-title font-semibold text-foreground" />
      <View className="gap-1">
        <T
          k="practice.speedRunScore"
          params={{ correct: practice.results?.correct ?? 0, total: practice.results?.total ?? 0 }}
          className="text-body text-muted-foreground"
        />
        {practice.elapsedMs === null ? null : (
          <T
            k="practice.speedRunTime"
            params={{ time: formatRunTime(practice.elapsedMs) }}
            className="text-body text-muted-foreground"
          />
        )}
        <T
          k="practice.speedRunStreak"
          params={{ count: longestStreak(practice.exercises) }}
          className="text-body text-muted-foreground"
        />
      </View>
      {missed.length > 0 ? (
        <View className="gap-3">
          <T k="practice.speedRunMissed" accessibilityRole="header" className="text-small text-muted-foreground" />
          {missed.map((exercise) => {
            const { answerText, partnerText } = exercise.feedback ?? {};
            return (
              <View key={exercise.id} className="flex-row items-start gap-3 border-b border-border pb-3">
                <Icon name="circle-x" size="sm" className="text-destructive" />
                <View className="min-w-0 flex-1 gap-1">
                  <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
                    {answerText === undefined ? displayPrompt(exercise.prompt) : fillScene(exercise.prompt, answerText)}
                  </Text>
                  {answerText === undefined || partnerText === undefined ? null : (
                    <T
                      k="practice.bothForms"
                      params={{ answer: answerText, partner: partnerText }}
                      className="text-small text-muted-foreground"
                    />
                  )}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <T k="practice.nothingToRevisit" className="text-body text-muted-foreground" />
      )}
      <PrimaryAction
        label={<T k="practice.goAgain" className="text-body font-semibold text-primary-foreground" />}
        accessibilityLabel={tp("practice.goAgain")}
        onPress={onAgain}
      />
    </Card>
  );
}
