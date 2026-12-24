import type { ApiClient } from "@vjt/api-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyValueStore } from "../firstRun.ts";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";

/**
 * Read Aloud (GLOSSARY.md, issue #143, ADR 0017): the Learner hears a sentence
 * or the whole Story spoken by the AI Provider on the `speech` task. This is
 * the platform-free half, shared by web and mobile; each app brings only a
 * `ReadAloudPlayer` (the thing that can play an MP3) and its controls.
 *
 * What it does:
 *   - `playSentence(i)` plays one sentence's clip once and moves nothing;
 *   - `playStory()` plays the Story Title (when it has one), then every sentence
 *     from the first, whatever is selected. It selects each sentence as it
 *     plays, so the Reading Panel follows, and the title selects nothing. Clips are separated by `gapMs` (300 ms);
 *   - every clip fetched is kept in memory until the reader leaves the Story,
 *     and one position has at most one request on its way. Once the Learner has
 *     played anything, the sentences before and after the selection (the title,
 *     which selects nothing, fetches sentence 0) are fetched ahead, and requests
 *     for positions that stopped being neighbours are aborted. A failed or
 *     aborted fetch is never kept and a failed prefetch is silent (ADR 0017);
 *   - the Learner selecting another sentence during Story playback makes
 *     playback jump there;
 *   - a failed clip stops playback with `state.status === "error"` and a
 *     message in the Interface Language; `retry()` tries that clip again and
 *     playback carries on from it. Nothing retries by itself;
 *   - a `409 speech_not_assigned` means no provider is on the `speech` task:
 *     `state` becomes `unavailable` and `available` false, and callers hide
 *     their controls.
 *
 * `available` comes from the task assignments (GET /ai-tasks), read once per
 * mount. While they load it is false, so the controls never flash in and then
 * out; if they cannot be read it is true, and the first 409 decides.
 *
 * Listening is not a Weak Signal: nothing here reports one or unblurs a
 * translation. Like the other hooks it never rejects.
 */

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25] as const;
export type ReadAloudSpeed = (typeof READ_ALOUD_SPEEDS)[number];
export const DEFAULT_READ_ALOUD_SPEED: ReadAloudSpeed = 1;
/** Where the playback speed is saved on this device (a per-device preference, not a server setting). */
export const READ_ALOUD_SPEED_STORAGE_KEY = "vjt.readAloudSpeed";

/** The gap between two clips of whole-Story playback. */
export const READ_ALOUD_GAP_MS = 300;

export function parseReadAloudSpeed(value: string | null): ReadAloudSpeed {
  const speed = READ_ALOUD_SPEEDS.find((s) => s === Number((value ?? "").trim()));
  return speed ?? DEFAULT_READ_ALOUD_SPEED;
}

/** The speed after `speed` on the toggle: 0.75 → 1 → 1.25 → 0.75. */
export function nextReadAloudSpeed(speed: ReadAloudSpeed): ReadAloudSpeed {
  const at = READ_ALOUD_SPEEDS.indexOf(speed);
  return READ_ALOUD_SPEEDS[(at + 1) % READ_ALOUD_SPEEDS.length] ?? DEFAULT_READ_ALOUD_SPEED;
}

/**
 * What a platform provides: one player for one clip at a time. `load` replaces
 * the current clip (and must drop the previous one's resources); `play` starts
 * it and rejects if the platform refuses (autoplay policy, a bad file);
 * `onEnded` registers the one callback to run when a clip plays to its end — it
 * must not fire for a clip that was replaced or paused. `setRate` takes the
 * playback rate (0.75, 1, 1.25) and must keep applying to clips loaded later.
 * `dispose` releases everything; the hook asks for a new player afterwards.
 */
export interface ReadAloudPlayer {
  load(audio: ArrayBuffer): Promise<void>;
  play(): Promise<void> | void;
  pause(): void;
  setRate(rate: number): void;
  onEnded(callback: () => void): void;
  dispose(): void;
}

/** What is being read: one sentence on its own, or the Story from some point on. */
export type ReadAloudMode = "sentence" | "story";

export type ReadAloudState =
  | { status: "idle" }
  /** `index` is the sentence's position; null is the Story Title. */
  | { status: "loading" | "playing" | "paused"; mode: ReadAloudMode; index: number | null }
  | { status: "error"; message: string }
  /** No provider on the `speech` task: hide the controls. */
  | { status: "unavailable" };

type HeldReadAloudState =
  | Exclude<ReadAloudState, { status: "error" }>
  | { status: "error"; failure: Failure };

export interface ReadAloudStory {
  id: string;
  /** Empty: the Story has no title to read. */
  title: string;
  sentenceCount: number;
}

export interface ReadAloudOptions {
  /** Must be a stable reference and already authenticate (see `useAuth`). */
  client: ApiClient;
  story: ReadAloudStory;
  /** The reader's selected sentence, and how to change it; playback follows it and moves it. */
  selected: number | null;
  setSelected(index: number | null): void;
  /** Called when a player is needed, and again after the old one was disposed. */
  createPlayer(): ReadAloudPlayer;
  /** Per-device storage for the playback speed (localStorage on web). */
  storage: KeyValueStore;
  /** Defaults to 300 ms; tests pass 0. */
  gapMs?: number;
}

export interface ReadAloudView {
  state: ReadAloudState;
  /** Whether the reader should show Read Aloud controls at all. */
  available: boolean;
  /** True while a clip is loading or playing: the play/pause button then pauses. */
  busy: boolean;
  /**
   * The play/pause button: pause while `busy`, resume when paused, otherwise
   * play the Story from the top.
   */
  toggle(): void;
  speed: ReadAloudSpeed;
  /** Applies at once to what is playing, and is saved on this device. */
  setSpeed(speed: ReadAloudSpeed): void;
  /**
   * Play one sentence once (the Reading Panel's replay). When nothing is playing
   * it plays just that sentence and does not change the selection. While
   * whole-Story playback is active (loading, playing or paused) it restarts that
   * sentence and the Story carries on from it, selecting it as playback does
   * (the sentence already selected, when it comes from the Reading Panel).
   */
  playSentence(index: number): void;
  /**
   * The bar's Repeat: restart the current sentence (or the Story Title) from the
   * beginning and keep the mode, so the Story carries on afterwards. Between two
   * sentences it repeats the one that just finished. Does nothing while loading,
   * idle, in error or unavailable.
   */
  repeat(): void;
  /** Whether `repeat` does anything now: playing (including the gap) or paused. */
  canRepeat: boolean;
  /** Play the Story from the top: the title (when it has one), then every sentence. */
  playStory(): void;
  /**
   * `resumeAt` (the phone reader's taps) is the sentence Story playback should
   * resume from when no clip is held: while one is loading, in the gap, or
   * already paused there. A held clip resumes mid-clip whatever it says.
   */
  pause(resumeAt?: number): void;
  /** Continue after `pause`. */
  resume(): void;
  /**
   * Move Story playback to the next sentence and play it; a no-op at the last
   * one. When nothing is playing it starts from the sentence after the selected
   * one (the first, when none is selected).
   */
  next(): void;
  /**
   * The same, backwards. During Story playback, before the first sentence it
   * goes back to the Story Title (the first sentence again when the Story has
   * none). Nothing playing: starts from the sentence before the selected one.
   */
  prev(): void;
  /** Stop and go idle; platforms call this when the reader leaves the foreground. */
  stop(): void;
  /** After an error: try the failed clip again; Story playback carries on from it. */
  retry(): void;
}

const TITLE = -1; // a position: the Story Title, before sentence 0

export type Clip = { ok: true; audio: ArrayBuffer } | { ok: false; failure: Failure; notAssigned: boolean };

const PLAY_FAILED: Failure = { source: "table", key: "readAloud.playFailed" };

/** One clip from the server; never rejects. Also used by useDictationAudio. */
export async function fetchClip(
  client: ApiClient,
  storyId: string,
  position: number,
  signal: AbortSignal,
): Promise<Clip> {
  try {
    const res =
      position === TITLE
        ? await client.GET("/stories/{storyId}/title/audio", {
            params: { path: { storyId } },
            parseAs: "arrayBuffer",
            signal,
          })
        : await client.GET("/stories/{storyId}/sentences/{index}/audio", {
            params: { path: { storyId, index: String(position) } },
            parseAs: "arrayBuffer",
            signal,
          });
    if (res.data) return { ok: true, audio: res.data as ArrayBuffer };
    const error = res.error as { code?: string; message?: string } | undefined;
    return {
      ok: false,
      failure: apiFailure(error, res.response.status),
      notAssigned: error?.code === "speech_not_assigned",
    };
  } catch {
    return { ok: false, failure: UNREACHABLE_FAILURE, notAssigned: false };
  }
}

/**
 * What one Story has fetched, by position: every clip that came back and the
 * requests still on their way (at most one per position, shared by whoever
 * wants it). Failures are never kept. A request that outlives its Story writes
 * into the store it started with, which nothing reads any more.
 */
function newClipStore() {
  const clips = new Map<number, ArrayBuffer>();
  const requests = new Map<number, { controller: AbortController; clip: Promise<Clip> }>();
  return {
    kept: (position: number) => clips.get(position),
    /** Kept or on its way. */
    has: (position: number) => clips.has(position) || requests.has(position),
    /** The request for `position`: the one already on its way, or a new one that forgets itself when it settles. */
    request(position: number, fetch: (signal: AbortSignal) => Promise<Clip>): Promise<Clip> {
      const underway = requests.get(position);
      if (underway) return underway.clip;
      const controller = new AbortController();
      const request = {
        controller,
        clip: fetch(controller.signal).then((clip) => {
          if (requests.get(position) === request) requests.delete(position);
          if (clip.ok) clips.set(position, clip.audio);
          return clip;
        }),
      };
      requests.set(position, request);
      return request.clip;
    },
    /** Give up on every request except those for `keep`; an aborted one is not kept. */
    abortExcept(keep: number[]) {
      for (const [position, request] of requests) {
        if (keep.includes(position)) continue;
        request.controller.abort();
        requests.delete(position);
      }
    },
    abortAll() {
      for (const request of requests.values()) request.controller.abort();
      requests.clear();
    },
  };
}

const isActive = (status: HeldReadAloudState["status"]) =>
  status === "loading" || status === "playing" || status === "paused";

/** Repeat restarts a clip that is playing (including the gap) or paused. */
const canRepeatIn = (status: HeldReadAloudState["status"]) => status === "playing" || status === "paused";

type Assignment = "loading" | "assigned" | "unassigned" | "unknown";

export function useReadAloud(options: ReadAloudOptions): ReadAloudView {
  const { client, story, selected, setSelected, storage } = options;
  const { language } = useInterfaceLanguage();
  const [held, setHeld] = useState<HeldReadAloudState>({ status: "idle" });
  // What the assignments said, and for which Story: another Story reads as loading again.
  const [assigned, setAssigned] = useState<{ storyId: string; value: Assignment } | null>(null);
  const assignment: Assignment = assigned?.storyId === story.id ? assigned.value : "loading";
  const [speed, setSpeedState] = useState<ReadAloudSpeed>(DEFAULT_READ_ALOUD_SPEED);

  // The latest of everything the callbacks below read, so they stay stable and
  // never act on a stale render.
  const latest = useRef({ story, selected, setSelected, createPlayer: options.createPlayer, gapMs: options.gapMs });
  useEffect(() => {
    latest.current = { story, selected, setSelected, createPlayer: options.createPlayer, gapMs: options.gapMs };
  });

  const speedRef = useRef<ReadAloudSpeed>(DEFAULT_READ_ALOUD_SPEED);
  const speedChosen = useRef(false);
  const playerRef = useRef<ReadAloudPlayer | null>(null);
  const statusRef = useRef<HeldReadAloudState["status"]>("idle");
  const modeRef = useRef<ReadAloudMode>("story");
  const positionRef = useRef(0);
  // Bumped by everything that starts or cancels playback: an older request
  // that finishes later sees it has been overtaken and does nothing.
  const run = useRef(0);
  // True while a clip is loaded and expected to end by itself.
  const clipPlaying = useRef(false);
  const gapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Where a pause that is not holding audio resumes: the clip that was still
  // loading, or the one the gap was about to start.
  const restartAt = useRef<number | null>(null);
  const failedAt = useRef<{ position: number; mode: ReadAloudMode } | null>(null);
  // What this Story has fetched, kept until the reader leaves it.
  const store = useRef(newClipStore());
  // Set by the first play in this Story: before it, selecting fetches nothing.
  const playedInStory = useRef(false);
  // The position whose clip playback is awaiting or playing (or resumes at, when
  // paused); prefetching never aborts it. Cleared by stop().
  const awaitedAt = useRef<number | null>(null);

  const commit = useCallback((next: HeldReadAloudState) => {
    statusRef.current = next.status;
    setHeld(next);
  }, []);

  const clearGap = () => {
    if (gapTimer.current !== null) clearTimeout(gapTimer.current);
    gapTimer.current = null;
  };

  const player = (): ReadAloudPlayer => {
    if (!playerRef.current) {
      const created = latest.current.createPlayer();
      created.onEnded(() => handleEnded());
      playerRef.current = created;
    }
    return playerRef.current;
  };

  const indexOf = (position: number) => (position === TITLE ? null : position);

  /** The position after `position` in the Story, or null at its end. */
  const after = (position: number): number | null => {
    const next = position + 1;
    return next < latest.current.story.sentenceCount ? next : null;
  };

  /** The position before `position`: the title ahead of sentence 0, when the Story has one. */
  const before = (position: number): number | null => {
    if (position > 0) return position - 1;
    return position === 0 && latest.current.story.title ? TITLE : null;
  };

  /** The clip for `position`: kept, already on its way, or a new request. Playback and prefetch share it. */
  const clipFor = (position: number): Promise<Clip> => {
    const storyClips = store.current;
    const kept = storyClips.kept(position);
    if (kept) return Promise.resolve({ ok: true, audio: kept });
    const storyId = latest.current.story.id;
    return storyClips.request(position, (signal) => fetchClip(client, storyId, position, signal));
  };

  /**
   * Fetch what is next to `anchor` (the position the Learner is at) and give up
   * on requests that no longer are. Aborting only frees requests still queued
   * for a server slot, so they don't wait ahead of a clip the Learner wants; the
   * server finishes (and saves) one that already holds a slot. The clip being
   * awaited or played is never given up on.
   * A prefetch's failure is silent: playing that position asks again.
   */
  const prefetchAround = (anchor: number | null) => {
    if (!playedInStory.current || anchor === null) return;
    const wanted = [before(anchor), after(anchor)].filter((p): p is number => p !== null);
    const storyClips = store.current;
    storyClips.abortExcept(awaitedAt.current === null ? wanted : [...wanted, awaitedAt.current]);
    for (const position of wanted) {
      if (!storyClips.has(position)) void clipFor(position);
    }
  };

  /** Where prefetching centres: the selection, or the title while it plays (it selects nothing). */
  const prefetchAnchor = (selection: number | null): number | null => {
    const onTitle = isActive(statusRef.current) && modeRef.current === "story" && positionRef.current === TITLE;
    return selection ?? (onTitle ? TITLE : null);
  };

  const fail = (position: number, mode: ReadAloudMode, clip: Extract<Clip, { ok: false }>) => {
    clipPlaying.current = false;
    playerRef.current?.pause();
    if (clip.notAssigned) {
      setAssigned({ storyId: latest.current.story.id, value: "unassigned" });
      commit({ status: "unavailable" });
      return;
    }
    failedAt.current = { position, mode };
    commit({ status: "error", failure: clip.failure });
  };

  const startAt = async (position: number, mode: ReadAloudMode): Promise<void> => {
    const mine = ++run.current;
    clearGap();
    restartAt.current = null;
    failedAt.current = null;
    clipPlaying.current = false;
    modeRef.current = mode;
    positionRef.current = position;
    awaitedAt.current = position;
    // Whole-Story playback moves the selection so the Reading Panel follows;
    // the title selects nothing.
    if (mode === "story") latest.current.setSelected(indexOf(position));
    commit({ status: "loading", mode, index: indexOf(position) });
    const audio = player();
    audio.pause();

    playedInStory.current = true;
    const pending = clipFor(position);
    // After the request for the clip being played, so it is first in the server's queue.
    // Whole-Story playback is at `position`; the selection of a replay stays where it is.
    prefetchAround(mode === "story" ? position : latest.current.selected);
    const clip = await pending;
    if (mine !== run.current) return;
    if (!clip.ok) return fail(position, mode, clip);
    try {
      await audio.load(clip.audio);
      if (mine !== run.current) return;
      audio.setRate(speedRef.current);
      clipPlaying.current = true;
      await audio.play();
    } catch {
      if (mine !== run.current) return;
      return fail(position, mode, { ok: false, failure: PLAY_FAILED, notAssigned: false });
    }
    if (mine !== run.current) return;
    commit({ status: "playing", mode, index: indexOf(position) });
  };

  const handleEnded = () => {
    if (!clipPlaying.current) return; // a clip that was replaced or paused
    clipPlaying.current = false;
    const next = modeRef.current === "story" ? after(positionRef.current) : null;
    if (next === null) {
      commit({ status: "idle" });
      return;
    }
    restartAt.current = next;
    gapTimer.current = setTimeout(() => {
      gapTimer.current = null;
      void startAt(next, "story");
    }, latest.current.gapMs ?? READ_ALOUD_GAP_MS);
  };

  const stop = useCallback(() => {
    run.current += 1;
    clearGap();
    clipPlaying.current = false;
    restartAt.current = null;
    failedAt.current = null;
    awaitedAt.current = null;
    playerRef.current?.pause();
    if (statusRef.current !== "unavailable") commit({ status: "idle" });
  }, [commit]);

  const playSentence = (index: number) => {
    const storyActive = isActive(statusRef.current) && modeRef.current === "story";
    void startAt(index, storyActive ? "story" : "sentence");
  };

  const repeat = () => {
    if (!canRepeatIn(statusRef.current)) return;
    // positionRef is the clip that is playing, paused, or just finished (the gap).
    void startAt(positionRef.current, modeRef.current);
  };

  const playStory = () => {
    const { story: current } = latest.current;
    if (current.title) return void startAt(TITLE, "story");
    if (current.sentenceCount > 0) void startAt(0, "story");
  };

  const pause = (resumeAt?: number) => {
    const status = statusRef.current;
    const mode = modeRef.current;
    const move = mode === "story" ? resumeAt : undefined;
    if (status === "loading" || status === "playing") {
      if (clipPlaying.current) {
        clipPlaying.current = false;
        playerRef.current?.pause();
        restartAt.current = null;
      } else {
        // Loading, or in the gap: nothing to hold, so resume starts a clip.
        restartAt.current ??= positionRef.current;
        run.current += 1;
        clearGap();
      }
    } else if (status !== "paused" || move === undefined || restartAt.current === null) {
      return;
    }
    // Only a pending restart moves: a held clip has none.
    if (move !== undefined && restartAt.current !== null) {
      restartAt.current = move;
      positionRef.current = move;
      awaitedAt.current = move;
    }
    commit({ status: "paused", mode, index: indexOf(positionRef.current) });
  };

  const resume = () => {
    if (statusRef.current !== "paused") return;
    const mode = modeRef.current;
    if (restartAt.current !== null) return void startAt(restartAt.current, mode);
    const audio = player();
    clipPlaying.current = true;
    commit({ status: "playing", mode, index: indexOf(positionRef.current) });
    void Promise.resolve()
      .then(() => audio.play())
      .catch(() => {
        clipPlaying.current = false;
        fail(positionRef.current, mode, { ok: false, failure: PLAY_FAILED, notAssigned: false });
      });
  };

  const step = (delta: 1 | -1) => {
    const { selected: from, story: current } = latest.current;
    const active = isActive(statusRef.current);
    const base = active ? positionRef.current : (from ?? (delta > 0 ? TITLE : 0));
    // From the title, "previous" stays on the title; elsewhere it stops at sentence 0.
    const first = active && current.title ? TITLE : 0;
    const target = Math.max(base === TITLE ? TITLE : first, base + delta);
    if (target >= current.sentenceCount) return;
    void startAt(target, "story");
  };

  const next = () => step(1);
  const prev = () => step(-1);

  const canRepeat = canRepeatIn(held.status);
  const busy = held.status === "loading" || held.status === "playing";
  const toggle = () => {
    if (statusRef.current === "loading" || statusRef.current === "playing") pause();
    else if (statusRef.current === "paused") resume();
    else playStory();
  };

  const retry = () => {
    const failed = failedAt.current;
    if (statusRef.current === "error" && failed) void startAt(failed.position, failed.mode);
  };

  const setSpeed = useCallback(
    (next: ReadAloudSpeed) => {
      speedChosen.current = true;
      speedRef.current = next;
      setSpeedState(next);
      playerRef.current?.setRate(next);
      storage.setItem(READ_ALOUD_SPEED_STORAGE_KEY, String(next)).catch(() => {
        // Storage refused: the speed lasts this visit only.
      });
    },
    [storage],
  );

  // The Learner selecting another sentence while the Story plays moves playback
  // there. The selection playback makes itself is the position it is already at.
  // Either way the selection is where prefetching centres, once something was played.
  useEffect(() => {
    const status = statusRef.current;
    if (selected !== null && modeRef.current === "story" && isActive(status) && selected !== positionRef.current) {
      if (status === "paused") {
        // Moves where it will resume, but does not start playing.
        run.current += 1;
        positionRef.current = selected;
        awaitedAt.current = selected;
        restartAt.current = selected;
        commit({ status: "paused", mode: "story", index: selected });
        prefetchAround(selected);
        return;
      }
      // startAt fetches around it, after the clip it plays.
      void startAt(selected, "story");
      return;
    }
    prefetchAround(prefetchAnchor(selected));
    // startAt reads everything through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // Which Story the hook is reading: a different one starts clean, with nothing
  // kept and nothing still on its way.
  useEffect(() => {
    return () => {
      stop();
      store.current.abortAll();
      store.current = newClipStore();
      playedInStory.current = false;
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, [story.id, stop]);

  useEffect(() => {
    let cancelled = false;
    const storyId = story.id;
    const remember = (value: Assignment) => {
      if (!cancelled) setAssigned({ storyId, value });
    };
    void (async () => {
      try {
        const { data } = await client.GET("/ai-tasks");
        if (!data) return remember("unknown");
        const speech = data.find((t) => t.task === "speech");
        remember(speech?.providerId ? "assigned" : "unassigned");
      } catch {
        remember("unknown");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, story.id]);

  useEffect(() => {
    let cancelled = false;
    void storage
      .getItem(READ_ALOUD_SPEED_STORAGE_KEY)
      .then((saved) => {
        // A choice made while this was reading wins over what was saved.
        if (cancelled || speedChosen.current) return;
        const parsed = parseReadAloudSpeed(saved);
        speedRef.current = parsed;
        setSpeedState(parsed);
      })
      .catch(() => {
        // Unreadable storage: the default stands.
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  const state = useMemo<ReadAloudState>(() => {
    if (held.status !== "error") return held;
    return { status: "error", message: renderFailure(language, held.failure) };
  }, [held, language]);

  return {
    state,
    available: assignment === "assigned" || assignment === "unknown",
    busy,
    toggle,
    speed,
    setSpeed,
    playSentence,
    repeat,
    canRepeat,
    playStory,
    pause,
    resume,
    next,
    prev,
    stop,
    retry,
  };
}
