import type { ApiClient, MinedSentence } from "@vjt/api-client";
import {
  highlightTargets,
  useMinedSentences,
  useMinedSnapshot,
  useMinedVoiceClips,
  useReadAloudExclusion,
  useT,
  type ReadAloudAside,
  type ReadAloudPlayer,
  type SnapshotHost,
  type VoiceClips,
} from "@vjt/core";
import { useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from "react-native";

import { T } from "../components/Text.tsx";
import { Icon } from "../components/ui/icon.tsx";
import { useJapaneseFont } from "../japaneseFont/index.tsx";
import { InlineError, Skeleton, SkeletonBar } from "../state/states.tsx";
import { MIN_TOUCH } from "../touch.ts";
import { createVoiceClipPlayer, fileSnapshotHost } from "./media.ts";

/**
 * The Mined Sentences section of the Dictionary Entry window (GLOSSARY: Mined
 * Sentence, issue #151), read-only like everything on Android in v1: the
 * sentences the Learner mined this word from, newest first. Each shows its
 * Snapshot as a thumbnail that opens full-screen on a tap, the sentence with
 * every occurrence of a Target Word's mined spelling highlighted, a play
 * button for the Voice Clip, the Source, and its translation, hidden until
 * the Learner taps it.
 *
 * A word with none shows nothing at all, not an empty state. A few are shown
 * with "show more" for the rest. Media are fetched only for what is shown or
 * played (`useMinedSnapshot`, `useMinedVoiceClips`). The Lookup row does not
 * show this section.
 */
export function MinedSentences({
  client,
  entSeq,
  createPlayer = createVoiceClipPlayer,
  snapshotHost = fileSnapshotHost,
  readAloud,
}: {
  client: ApiClient;
  entSeq: number;
  /** The reader's Read Aloud, when this is shown in the reader: a Voice Clip and Read Aloud never play together. */
  readAloud?: ReadAloudAside;
  /** Overrides the Voice Clip player (tests; the app plays through expo-audio). */
  createPlayer?: () => ReadAloudPlayer;
  snapshotHost?: SnapshotHost;
}) {
  const { tp } = useT();
  const { state, showMore, reload } = useMinedSentences(client, entSeq);
  const clips = useMinedVoiceClips(client, createPlayer);
  useReadAloudExclusion(clips, readAloud);

  if (state.status === "loading") return <Skeleton lines={1} />;
  if (state.status === "error") {
    return <InlineError message={<T k="mining.loadFailed" params={{ message: state.message }} />} onRetry={reload} />;
  }
  if (state.sentences.length === 0) return null;

  return (
    <View testID="mined-sentences" style={styles.section}>
      <T
        k="mining.sectionTitle"
        accessibilityRole="header"
        className="text-caption text-muted-foreground"
        style={styles.heading}
      />
      {state.sentences.map((sentence) => (
        <MinedSentenceCard
          key={sentence.id}
          client={client}
          sentence={sentence}
          clips={clips}
          snapshotHost={snapshotHost}
        />
      ))}
      {state.moreError ? (
        <T
          k="mining.loadFailed"
          params={{ message: state.moreError }}
          accessibilityRole="alert"
          className="text-small text-destructive"
        />
      ) : null}
      {state.remaining > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tp("mining.showMore", { count: state.remaining })}
          accessibilityState={{ disabled: state.loadingMore }}
          disabled={state.loadingMore}
          onPress={showMore}
          className="min-h-11 justify-center self-start rounded-lg border border-primary px-4 active:bg-accent"
        >
          <T k="mining.showMore" params={{ count: state.remaining }} className="text-body font-semibold text-primary" />
        </Pressable>
      ) : null}
    </View>
  );
}

function MinedSentenceCard({
  client,
  sentence,
  clips,
  snapshotHost,
}: {
  client: ApiClient;
  sentence: MinedSentence;
  clips: VoiceClips;
  snapshotHost: SnapshotHost;
}) {
  const jp = useJapaneseFont();
  const parts = highlightTargets(sentence.text, sentence.targets);
  const clipError = clips.state.status === "error" && clips.state.id === sentence.id ? clips.state.message : null;
  return (
    <View testID={`mined-sentence-${sentence.id}`} className="gap-2 rounded-lg border border-border p-3">
      {sentence.hasSnapshot ? <Snapshot client={client} id={sentence.id} version={sentence.updatedAt} host={snapshotHost} /> : null}
      <View style={styles.sentenceRow}>
        <Text testID="mined-text" className={`text-title-sm text-foreground ${jp.regular}`} style={styles.sentence}>
          {parts.map((part, i) =>
            part.target ? (
              // The Target Word: a bold face and a tinted background, so the mark never rests on colour alone.
              <Text key={i} testID="mined-target" className={`bg-accent text-accent-foreground ${jp.bold}`}>
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
        </Text>
        {sentence.hasVoiceClip ? <VoiceClipButton id={sentence.id} clips={clips} /> : null}
      </View>
      {clipError ? (
        <Text accessibilityRole="alert" className="text-caption text-destructive">
          {clipError}
        </Text>
      ) : null}
      {sentence.source !== "" ? (
        <T k="mining.source" params={{ source: sentence.source }} className="text-caption text-muted-foreground" />
      ) : null}
      <Translation id={sentence.id} translation={sentence.translation} />
    </View>
  );
}

function VoiceClipButton({ id, clips }: { id: string; clips: VoiceClips }) {
  const { tp } = useT();
  const { state } = clips;
  const mine = state.status !== "idle" && state.id === id ? state.status : "idle";
  const active = mine === "loading" || mine === "playing";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tp(active ? "mining.voiceClipStop" : "mining.voiceClipPlay")}
      accessibilityState={{ busy: mine === "loading" }}
      onPress={() => clips.toggle(id)}
      style={styles.voiceButton}
    >
      {mine === "loading" ? (
        <ActivityIndicator size="small" />
      ) : (
        <Icon name={mine === "playing" ? "square" : "volume-2"} size="md" className="text-muted-foreground" />
      )}
    </Pressable>
  );
}

/**
 * The translation, hidden until the Learner taps it the way a Sentence
 * Translation is (tap again to hide). Android has no blur filter, so the
 * hidden text is made transparent, as in the Reading Panel. The reveal is this
 * sentence's alone and is not saved: it neither changes the reading setting nor
 * is a Weak Signal. Until the server has a translation there is nothing to hide.
 */
function Translation({ id, translation }: { id: string; translation: string | null }) {
  const { tp } = useT();
  const [revealed, setRevealed] = useState(false);
  if (translation === null) {
    return <T k="mining.noTranslation" className="text-caption text-muted-foreground" style={styles.italic} />;
  }
  const hidden = !revealed;
  return (
    <View>
      <Pressable
        testID={`mined-translation-${id}`}
        accessibilityRole="button"
        accessibilityLabel={tp("mining.translationAria")}
        accessibilityHint={tp(hidden ? "mobile.readerTapToShowTranslation" : "mobile.readerTapToHideTranslation")}
        onPress={() => setRevealed(hidden)}
        // The hiding is an inline style: Android has no filter support, so the hidden text is made transparent.
        style={hidden ? [styles.translation, { opacity: 0 }] : styles.translation}
      >
        <Text className="text-small text-muted-foreground" style={styles.italic}>
          {translation}
        </Text>
      </Pressable>
      {hidden ? <T k="mobile.readerHiddenTapToShow" className="text-caption text-muted-foreground" /> : null}
    </View>
  );
}

function Snapshot({
  client,
  id,
  version,
  host,
}: {
  client: ApiClient;
  id: string;
  version: string;
  host: SnapshotHost;
}) {
  const { tp } = useT();
  const { state, reload } = useMinedSnapshot(client, id, host, version);
  const [open, setOpen] = useState(false);

  if (state.status === "loading") return <SkeletonBar width={THUMB.width} height={THUMB.height} />;
  if (state.status === "error") {
    return <InlineError message={<T k="mining.snapshotFailed" />} onRetry={reload} />;
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tp("mining.snapshotEnlargeAria")}
        onPress={() => setOpen(true)}
        className="overflow-hidden rounded-md border border-border"
        style={THUMB}
      >
        <Image
          testID="mined-snapshot"
          source={{ uri: state.url }}
          accessibilityLabel={tp("mining.snapshotAlt")}
          resizeMode="cover"
          style={THUMB}
        />
      </Pressable>
      {/* Back (onRequestClose) and a tap anywhere close it; the Modal sits above the Dictionary Entry window. */}
      <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={() => setOpen(false)}>
        <Pressable
          testID="mined-snapshot-large"
          accessibilityRole="button"
          accessibilityLabel={tp("mining.snapshotCloseAria")}
          onPress={() => setOpen(false)}
          className="bg-backdrop"
          style={styles.lightbox}
        >
          <Image
            source={{ uri: state.url }}
            accessibilityLabel={tp("mining.snapshotAlt")}
            resizeMode="contain"
            style={styles.large}
          />
        </Pressable>
      </Modal>
    </>
  );
}

const THUMB = { width: 144, height: 80 } as const;

const styles = StyleSheet.create({
  section: { gap: 12, marginTop: 4, paddingBottom: 4 },
  heading: { fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4 },
  sentenceRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  sentence: { flex: 1, flexShrink: 1 },
  voiceButton: { minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, marginVertical: -10, alignItems: "center", justifyContent: "center" },
  translation: { paddingVertical: 4 },
  italic: { fontStyle: "italic" },
  lightbox: { flex: 1, alignItems: "center", justifyContent: "center", padding: 12 },
  large: { width: "100%", height: "100%" },
});
