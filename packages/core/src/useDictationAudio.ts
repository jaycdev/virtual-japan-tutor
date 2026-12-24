import type { ApiClient } from "@vjt/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useInterfaceLanguage } from "./i18n/context.ts";
import { renderFailure, type Failure } from "./i18n/failure.ts";
import { translatePlain } from "./i18n/translate.ts";
import { fetchClip, type Clip, type ReadAloudPlayer } from "./reader/useReadAloud.ts";

/**
 * The audio of Listening Dictation, shared by web and mobile. It plays the
 * current sentence as it appears and on demand, and keeps only that clip and
 * the next one: others are aborted and dropped. A clip that arrives after its
 * sentence has gone, or after `stop`, is not played.
 */

/** A sentence's clip, as the sentence audio route addresses it. */
export interface DictationClip {
  storyId: string;
  sentenceIndex: number;
}

export interface DictationAudio {
  loading: boolean;
  /** Why nothing was heard, in the Interface Language; "Play again" retries. */
  problem: string | null;
  play(): void;
  playSlowly(): void;
  /** For leaving the page. */
  stop(): void;
}

const SLOW_RATE = 0.75;

type Problem = { kind: "blocked" } | { kind: "failed"; failure: Failure };

interface Request {
  clip: Promise<Clip>;
  abort: AbortController;
}

const keyOf = (clip: DictationClip) => `${clip.storyId}/${clip.sentenceIndex}`;

export function useDictationAudio({
  client,
  current,
  next,
  createPlayer,
}: {
  client: ApiClient;
  current: DictationClip;
  next: DictationClip | null;
  createPlayer(): ReadAloudPlayer;
}): DictationAudio {
  const { language } = useInterfaceLanguage();
  // What happened to one sentence's clip; any other sentence is still loading.
  const [outcome, setOutcome] = useState<{ key: string; loading: boolean; problem: Problem | null } | null>(null);
  const requests = useRef(new Map<string, Request>());
  const player = useRef<ReadAloudPlayer | null>(null);
  // Each play or stop takes a new turn; work from an older one does nothing.
  const turn = useRef(0);
  const makePlayer = useRef(createPlayer);

  const request = useCallback(
    ({ storyId, sentenceIndex }: DictationClip): Promise<Clip> => {
      const key = keyOf({ storyId, sentenceIndex });
      const held = requests.current.get(key);
      if (held) return held.clip;
      const abort = new AbortController();
      const entry: Request = { abort, clip: fetchClip(client, storyId, sentenceIndex, abort.signal) };
      requests.current.set(key, entry);
      // A failure is not kept, so playing again asks again.
      void entry.clip.then((clip) => {
        if (!clip.ok && requests.current.get(key) === entry) requests.current.delete(key);
      });
      return entry.clip;
    },
    [client],
  );

  const playAt = useCallback(
    async (target: DictationClip, rate: number) => {
      const mine = ++turn.current;
      player.current?.pause();
      const settle = (problem: Problem | null) => setOutcome({ key: keyOf(target), loading: false, problem });
      const clip = await request(target);
      if (mine !== turn.current) return;
      if (!clip.ok) {
        settle({ kind: "failed", failure: clip.failure });
        return;
      }
      const output = (player.current ??= makePlayer.current());
      try {
        output.setRate(rate);
        // A copy: a player may take the buffer, and the clip is played again.
        await output.load(clip.audio.slice(0));
      } catch {
        if (mine === turn.current) settle({ kind: "failed", failure: { source: "table", key: "readAloud.playFailed" } });
        return;
      }
      if (mine !== turn.current) return;
      settle(null);
      try {
        await output.play();
      } catch {
        // Autoplay refused: a press on Play again is allowed.
        if (mine === turn.current) settle({ kind: "blocked" });
      }
    },
    [request],
  );

  // Declared first, so on unmount everything is dropped before anything else.
  useEffect(() => {
    const held = requests.current;
    return () => {
      turn.current += 1;
      for (const { abort } of held.values()) abort.abort();
      held.clear();
      player.current?.dispose();
      player.current = null;
    };
  }, []);

  const { storyId, sentenceIndex } = current;
  const currentKey = keyOf(current);
  // After a stop nothing is loading, whether or not the clip had settled.
  const stop = useCallback(() => {
    turn.current += 1;
    player.current?.pause();
    setOutcome((prev) => ({
      key: currentKey,
      loading: false,
      problem: prev?.key === currentKey ? prev.problem : null,
    }));
  }, [currentKey]);
  const nextStoryId = next?.storyId;
  const nextIndex = next?.sentenceIndex;

  useEffect(() => {
    const wanted = new Set([currentKey]);
    const following =
      nextStoryId === undefined || nextIndex === undefined ? null : { storyId: nextStoryId, sentenceIndex: nextIndex };
    if (following) wanted.add(keyOf(following));
    for (const [key, { abort }] of requests.current) {
      if (wanted.has(key)) continue;
      abort.abort();
      requests.current.delete(key);
    }
    if (following) void request(following);
  }, [currentKey, nextStoryId, nextIndex, request]);

  useEffect(() => {
    void playAt({ storyId, sentenceIndex }, 1);
    return () => {
      turn.current += 1;
      player.current?.pause();
    };
  }, [storyId, sentenceIndex, playAt]);

  const replay = useCallback(
    (rate: number) => {
      setOutcome({ key: keyOf({ storyId, sentenceIndex }), loading: true, problem: null });
      void playAt({ storyId, sentenceIndex }, rate);
    },
    [storyId, sentenceIndex, playAt],
  );
  const play = useCallback(() => replay(1), [replay]);
  const playSlowly = useCallback(() => replay(SLOW_RATE), [replay]);

  const shown = outcome?.key === currentKey ? outcome : null;
  const problem = shown?.problem ?? null;

  return {
    loading: shown?.loading ?? true,
    problem:
      problem === null
        ? null
        : problem.kind === "blocked"
          ? translatePlain(language, "practice.audioBlocked")
          : renderFailure(language, problem.failure),
    play,
    playSlowly,
    stop,
  };
}
