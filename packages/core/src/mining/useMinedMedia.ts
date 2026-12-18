import type { ApiClient } from "@vjt/api-client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";
import type { ReadAloudPlayer } from "../reader/useReadAloud.ts";

/**
 * A Mined Sentence's Snapshot and Voice Clip, read on demand (GLOSSARY: Snapshot,
 * Voice Clip; ADR 0019, issue #151). The server keeps them behind their own
 * authenticated routes and the listing never carries them, so a client fetches
 * the bytes with its own bearer header, only for the sentence being shown or
 * played, and hands them to the platform: a blob URL on the web, a file in the
 * cache directory on Android. Nothing here ever builds a bare, unauthenticated
 * `src`.
 */

/** A Snapshot the platform can draw, and how to give it back when it is no longer shown. */
export interface SnapshotUrl {
  url: string;
  release(): void;
}

/** What a platform provides: turn a Snapshot's WebP bytes into something its image view can load. */
export interface SnapshotHost {
  create(bytes: ArrayBuffer): Promise<SnapshotUrl> | SnapshotUrl;
}

export type MinedSnapshotState =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "error"; message: string };

export interface MinedSnapshotRead {
  state: MinedSnapshotState;
  /** Ask again after an error. */
  reload(): void;
}

type HeldSnapshot = { key: string; url: string } | { key: string; failure: Failure };

/**
 * One Mined Sentence's Snapshot. Fetched when the component using it mounts
 * (the Dictionary Entry mounts it only for the sentences it shows) and given
 * back to the platform when it unmounts, when `id` changes or a `reload` starts
 * over, so a Snapshot never outlives its turn on screen. `host` must be a
 * stable reference. `version` is the sentence's `updatedAt`: when it changes
 * (a merge that replaced the picture) the Snapshot is read again.
 */
export function useMinedSnapshot(client: ApiClient, id: string, host: SnapshotHost, version = ""): MinedSnapshotRead {
  const { language } = useInterfaceLanguage();
  const [attempt, setAttempt] = useState(0);
  const key = `${id}@${version}:${attempt}`;
  const [held, setHeld] = useState<HeldSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let created: SnapshotUrl | null = null;
    const fail = (failure: Failure) => {
      if (!cancelled) setHeld({ key, failure });
    };
    void (async () => {
      try {
        const res = await client.GET("/mining/sentences/{id}/snapshot", {
          params: { path: { id } },
          parseAs: "arrayBuffer",
          signal: controller.signal,
        });
        if (cancelled) return;
        if (!res.data) {
          fail(apiFailure(res.error as { code?: string; message?: string } | undefined, res.response.status));
          return;
        }
        let made: SnapshotUrl;
        try {
          made = await host.create(res.data as ArrayBuffer);
        } catch {
          // The server answered; it is this device that could not make the picture.
          fail({ source: "table", key: "mining.snapshotFailed" });
          return;
        }
        if (cancelled) {
          made.release();
          return;
        }
        created = made;
        setHeld({ key, url: made.url });
      } catch {
        fail(UNREACHABLE_FAILURE);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
      created?.release();
    };
  }, [client, id, host, key]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  let state: MinedSnapshotState = { status: "loading" };
  if (held && held.key === key) {
    state =
      "url" in held
        ? { status: "ready", url: held.url }
        : { status: "error", message: renderFailure(language, held.failure) };
  }
  return { state, reload };
}

export type VoiceClipState =
  | { status: "idle" }
  /** `id` is the Mined Sentence whose clip is being fetched or heard. */
  | { status: "loading" | "playing"; id: string }
  | { status: "error"; id: string; message: string };

type HeldVoiceClipState =
  | Exclude<VoiceClipState, { status: "error" }>
  | { status: "error"; id: string; failure: Failure };

export interface VoiceClips {
  state: VoiceClipState;
  /**
   * The play button of one Mined Sentence: stops its clip while it is loading
   * or playing, otherwise plays it from the start (stopping whichever other
   * clip was playing, so two never overlap). The clip is fetched the first time
   * and kept in memory until the hook unmounts.
   */
  toggle(id: string): void;
  /** Stop the clip that is loading or playing, if any (Read Aloud starting): an idle or failed state is left as it is. */
  stop(): void;
}

const PLAY_FAILED: Failure = { source: "table", key: "mining.voiceClipFailed" };

/**
 * Voice Clip playback for a list of Mined Sentences: one player for all of
 * them, so only one clip is heard at a time. `createPlayer` is a platform's
 * clip player (the same `ReadAloudPlayer` Read Aloud plays through) set up for
 * Ogg Opus, which is what the server stores; it is created on the first play
 * and disposed when the hook unmounts, with the clips kept in the meantime. A
 * clip that fails to fetch or play leaves `state.status === "error"` for that
 * sentence until the next press. Like the other hooks it never rejects.
 */
export function useMinedVoiceClips(client: ApiClient, createPlayer: () => ReadAloudPlayer): VoiceClips {
  const { language } = useInterfaceLanguage();
  const [held, setHeld] = useState<HeldVoiceClipState>({ status: "idle" });

  const latest = useRef({ client, createPlayer });
  useEffect(() => {
    latest.current = { client, createPlayer };
  });

  const statusRef = useRef<HeldVoiceClipState>({ status: "idle" });
  const playerRef = useRef<ReadAloudPlayer | null>(null);
  const clips = useRef(new Map<string, ArrayBuffer>());
  const controller = useRef<AbortController | null>(null);
  // Bumped by everything that starts or stops a clip: an older request that
  // finishes later sees it was overtaken and does nothing.
  const run = useRef(0);
  // True while a loaded clip is expected to end by itself.
  const clipActive = useRef(false);

  const commit = useCallback((next: HeldVoiceClipState) => {
    statusRef.current = next;
    setHeld(next);
  }, []);

  const player = useCallback((): ReadAloudPlayer => {
    if (!playerRef.current) {
      const created = latest.current.createPlayer();
      created.onEnded(() => {
        if (!clipActive.current) return; // a clip that was replaced or stopped
        clipActive.current = false;
        commit({ status: "idle" });
      });
      playerRef.current = created;
    }
    return playerRef.current;
  }, [commit]);

  const stop = useCallback(() => {
    run.current += 1;
    controller.current?.abort();
    controller.current = null;
    clipActive.current = false;
    playerRef.current?.pause();
    commit({ status: "idle" });
  }, [commit]);

  const start = useCallback(
    async (id: string) => {
      const mine = ++run.current;
      controller.current?.abort();
      controller.current = null;
      clipActive.current = false;
      playerRef.current?.pause();
      commit({ status: "loading", id });

      const fail = (failure: Failure) => {
        clipActive.current = false;
        commit({ status: "error", id, failure });
      };

      let audio = clips.current.get(id);
      if (!audio) {
        const abort = new AbortController();
        controller.current = abort;
        try {
          const res = await latest.current.client.GET("/mining/sentences/{id}/voice-clip", {
            params: { path: { id } },
            parseAs: "arrayBuffer",
            signal: abort.signal,
          });
          if (mine !== run.current) return;
          if (!res.data) {
            return fail(apiFailure(res.error as { code?: string; message?: string } | undefined, res.response.status));
          }
          audio = res.data as ArrayBuffer;
          clips.current.set(id, audio);
        } catch {
          if (mine !== run.current) return;
          return fail(UNREACHABLE_FAILURE);
        }
      }

      try {
        const clipPlayer = player();
        await clipPlayer.load(audio);
        if (mine !== run.current) return;
        clipActive.current = true;
        await clipPlayer.play();
      } catch {
        if (mine !== run.current) return;
        return fail(PLAY_FAILED);
      }
      // A clip that already ended by the time play() settled is idle, not playing.
      if (mine === run.current && clipActive.current) commit({ status: "playing", id });
    },
    [commit, player],
  );

  const toggle = useCallback(
    (id: string) => {
      const current = statusRef.current;
      if ((current.status === "loading" || current.status === "playing") && current.id === id) stop();
      else void start(id);
    },
    [start, stop],
  );

  const stopPlaying = useCallback(() => {
    const current = statusRef.current;
    if (current.status === "loading" || current.status === "playing") stop();
  }, [stop]);

  // Leaving the Dictionary Entry: nothing keeps playing, and the clips go.
  useEffect(() => {
    const clipStore = clips.current;
    return () => {
      run.current += 1;
      controller.current?.abort();
      clipActive.current = false;
      playerRef.current?.dispose();
      playerRef.current = null;
      clipStore.clear();
    };
  }, []);

  const state = useMemo<VoiceClipState>(() => {
    if (held.status !== "error") return held;
    return { status: "error", id: held.id, message: renderFailure(language, held.failure) };
  }, [held, language]);

  return { state, toggle, stop: stopPlaying };
}

/**
 * What a Voice Clip needs to know of the reader's Read Aloud: whether it is
 * loading or playing, and a way to pause it (`ReadAloudView` has both).
 */
export interface ReadAloudAside {
  busy: boolean;
  pause(): void;
}

/**
 * Keeps a Voice Clip and Read Aloud from being heard together: a clip that
 * starts loading pauses Read Aloud, and Read Aloud starting stops the clip.
 * Without a Read Aloud (a Dictionary Entry outside the reader) it does nothing.
 */
export function useReadAloudExclusion(clips: Pick<VoiceClips, "state" | "stop">, readAloud: ReadAloudAside | undefined) {
  const clipLive = clips.state.status === "loading" || clips.state.status === "playing";
  const busy = readAloud?.busy ?? false;
  const { stop } = clips;
  // `pause` changes on every render of the reader; only a clip starting should call it.
  const pauseReadAloud = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    pauseReadAloud.current = readAloud?.pause;
  });
  useEffect(() => {
    if (clipLive) pauseReadAloud.current?.();
  }, [clipLive]);
  useEffect(() => {
    if (busy) stop();
  }, [busy, stop]);
}
