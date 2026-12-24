// The end of any Practice Mode run on the phone (web twin:
// apps/web/src/practice/RunResults.tsx). Time and streak are not saved.
import { formatRunTime, longestStreak, useT, type PracticeView, type RunMode } from "@vjt/core";
import { Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { Card, PrimaryAction } from "./shared.tsx";

export function RunResults({
  practice,
  mode,
  onAgain,
}: {
  practice: PracticeView;
  mode: RunMode;
  onAgain: () => void;
}) {
  const jp = useJapaneseFont();
  const { tp } = useT();
  const missed = mode.missed(practice.exercises);
  // Only Listening Dictation can leave nothing to score.
  const allSkipped = practice.results?.total === 0;

  return (
    <Card>
      <T k={mode.complete} accessibilityRole="header" className="text-title font-semibold text-foreground" />
      {allSkipped ? (
        <T k="practice.allSkipped" className="text-body text-muted-foreground" />
      ) : (
        <>
          <View className="gap-1">
            <T
              k="practice.runScore"
              params={{ correct: practice.results?.correct ?? 0, total: practice.results?.total ?? 0 }}
              className="text-body text-muted-foreground"
            />
            {practice.elapsedMs === null ? null : (
              <T
                k="practice.runTime"
                params={{ time: formatRunTime(practice.elapsedMs) }}
                className="text-body text-muted-foreground"
              />
            )}
            <T
              k="practice.runStreak"
              params={{ count: longestStreak(practice.exercises) }}
              className="text-body text-muted-foreground"
            />
          </View>
          {missed.length > 0 ? (
            <View className="gap-3">
              <T k={mode.missedHeading} accessibilityRole="header" className="text-small text-muted-foreground" />
              {missed.map(({ key, japanese, english }) => (
                <View key={key} className="flex-row items-start gap-3 border-b border-border pb-3">
                  <Icon name="circle-x" size="sm" className="text-destructive" />
                  <View className="min-w-0 flex-1 gap-1">
                    <Text testID="scene-japanese" className={`text-body text-foreground ${jp.regular}`}>
                      {japanese}
                    </Text>
                    {english === undefined ? null : <Text className="text-small text-muted-foreground">{english}</Text>}
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <T k="practice.nothingToRevisit" className="text-body text-muted-foreground" />
          )}
        </>
      )}
      <PrimaryAction
        label={<T k="practice.goAgain" className="text-body font-semibold text-primary-foreground" />}
        accessibilityLabel={tp("practice.goAgain")}
        onPress={onAgain}
      />
    </Card>
  );
}
