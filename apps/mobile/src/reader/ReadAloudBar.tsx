import { nextReadAloudSpeed, useT, type ReadAloudView } from "@vjt/core";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon";

/**
 * The Read Aloud bar (GLOSSARY.md, issue #143): a slim strip at the bottom of
 * the reader. Play/pause reads the whole Story from the top (the title, then
 * each sentence); ‹ › move playback a sentence; ↺ repeats the current one; the
 * speed toggle cycles 0.75× / 1× / 1.25×. A failed clip stops playback and says
 * so here, with a Retry. With no speech provider assigned the bar is not drawn
 * at all.
 */
export function ReadAloudBar({ readAloud }: { readAloud: ReadAloudView }) {
  const { tp } = useT();
  if (!readAloud.available) return null;
  const { state } = readAloud;
  if (state.status === "unavailable") return null;

  const { busy, toggle } = readAloud;

  return (
    <View
      testID="read-aloud-bar"
      accessibilityLabel={tp("readAloud.title")}
      style={styles.bar}
      className="border-t border-border bg-card"
    >
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("readAloud.prevSentence")}
          onPress={readAloud.prev}
          style={styles.button}
        >
          <Icon name="skip-back" size="md" className="text-foreground" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("readAloud.replaySentence")}
          accessibilityState={{ disabled: !readAloud.canRepeat }}
          disabled={!readAloud.canRepeat}
          onPress={readAloud.repeat}
          style={[styles.button, !readAloud.canRepeat && styles.disabled]}
        >
          <Icon name="rotate-ccw" size="md" className="text-foreground" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp(busy ? "readAloud.pause" : "readAloud.play")}
          onPress={toggle}
          style={styles.button}
          className="bg-primary"
        >
          {state.status === "loading" ? (
            <ActivityIndicator size="small" />
          ) : (
            <Icon name={busy ? "pause" : "play"} size="md" className="text-primary-foreground" />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("readAloud.nextSentence")}
          onPress={readAloud.next}
          style={styles.button}
        >
          <Icon name="skip-forward" size="md" className="text-foreground" />
        </Pressable>
        <View style={styles.status} role="status" accessibilityLiveRegion="polite">
          {state.status === "loading" ? (
            <T k="readAloud.loading" className="text-small text-muted-foreground" />
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("readAloud.speed", { speed: readAloud.speed })}
          onPress={() => readAloud.setSpeed(nextReadAloudSpeed(readAloud.speed))}
          style={styles.button}
        >
          <Text className="text-small text-foreground">{tp("readAloud.speedLabel", { speed: readAloud.speed })}</Text>
        </Pressable>
      </View>
      {state.status === "error" ? (
        <View style={styles.error} accessibilityRole="alert">
          <Text className="text-small text-destructive" style={styles.errorText}>
            {state.message}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={readAloud.retry}
            style={styles.retry}
            className="border-border"
          >
            <T k="common.retry" className="text-small text-foreground" />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 12, paddingVertical: 4, gap: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 4 },
  button: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  disabled: { opacity: 0.4 },
  status: { flex: 1, paddingHorizontal: 8 },
  error: { flexDirection: "row", alignItems: "center", gap: 10, paddingBottom: 6 },
  errorText: { flex: 1, flexShrink: 1 },
  retry: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: "center" },
});
