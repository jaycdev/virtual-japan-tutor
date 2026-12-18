import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Android Read Aloud player (issue #143) over expo-audio and
 * expo-file-system, both faked here: the native modules cannot run in jsdom, so
 * these tests pin how the player drives them (file per clip, replace, rate,
 * end-of-clip, cleanup). Playing real audio is a device check.
 */

const fakes = vi.hoisted(() => {
  const files = new Map<string, Uint8Array>();
  const players: Array<{
    source: { uri: string };
    playing: boolean;
    rates: number[];
    removed: boolean;
    log: string[];
    emit: (status: { didJustFinish: boolean }) => void;
    listenerRemoved: boolean;
  }> = [];
  // A test sets this to hold a write until it lets it go.
  const hold: { beforeWrite: ((content: Uint8Array) => Promise<void>) | null } = { beforeWrite: null };
  return { files, players, hold };
});

vi.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
    }
    get exists() {
      return fakes.files.has(this.uri);
    }
    create() {
      fakes.files.set(this.uri, new Uint8Array());
    }
    async write(content: Uint8Array) {
      await fakes.hold.beforeWrite?.(content);
      fakes.files.set(this.uri, content);
    }
    delete() {
      fakes.files.delete(this.uri);
    }
  }
  return { File, Paths: { cache: { uri: "file:///cache" } } };
});

vi.mock("expo-audio", () => ({
  createAudioPlayer: (source: { uri: string }) => {
    let listener: ((s: { didJustFinish: boolean }) => void) | null = null;
    const player = {
      source,
      playing: false,
      rates: [] as number[],
      removed: false,
      log: [] as string[],
      listenerRemoved: false,
      emit: (s: { didJustFinish: boolean }) => listener?.(s),
      play() {
        player.playing = true;
        player.log.push("play");
      },
      pause() {
        player.playing = false;
        player.log.push("pause");
      },
      replace(next: { uri: string }) {
        player.source = next;
        player.log.push("replace");
      },
      setPlaybackRate(rate: number) {
        player.rates.push(rate);
      },
      addListener(_event: string, fn: (s: { didJustFinish: boolean }) => void) {
        listener = fn;
        return {
          remove() {
            listener = null;
            player.listenerRemoved = true;
          },
        };
      },
      remove() {
        player.removed = true;
      },
    };
    fakes.players.push(player);
    return player;
  },
}));

import { createExpoAudioPlayer, VOICE_CLIP_FILE } from "./audioPlayer.ts";

const clip = (n: number) => new Uint8Array([n, n, n]).buffer;

beforeEach(() => {
  fakes.files.clear();
  fakes.players.length = 0;
  fakes.hold.beforeWrite = null;
});

describe("createExpoAudioPlayer", () => {
  it("writes the clip to a cache file and plays it", async () => {
    const player = createExpoAudioPlayer();
    await player.load(clip(1));
    expect(fakes.files.size).toBe(1);
    const [uri] = [...fakes.files.keys()];
    expect(uri).toMatch(/^file:\/\/\/cache\/read-aloud-.*\.mp3$/);
    expect([...fakes.files.get(uri)!]).toEqual([1, 1, 1]);
    expect(fakes.players[0]?.source).toEqual({ uri });
    await player.play();
    expect(fakes.players[0]?.playing).toBe(true);
    player.pause();
    expect(fakes.players[0]?.playing).toBe(false);
  });

  it("writes a Voice Clip to an .ogg file, so the platform player reads it as Opus in Ogg", async () => {
    const player = createExpoAudioPlayer(VOICE_CLIP_FILE);
    await player.load(clip(1));
    const [uri] = [...fakes.files.keys()];
    expect(uri).toMatch(/^file:\/\/\/cache\/voice-clip-.*\.ogg$/);
    expect(fakes.players[0]?.source).toEqual({ uri });
  });

  it("replaces the source with the next clip and deletes the previous file", async () => {
    const player = createExpoAudioPlayer();
    await player.load(clip(1));
    const first = [...fakes.files.keys()][0];
    await player.load(clip(2));
    expect(fakes.players).toHaveLength(1); // one player, source replaced
    expect(fakes.files.has(first)).toBe(false);
    expect(fakes.files.size).toBe(1);
    const second = [...fakes.files.keys()][0];
    expect(second).not.toBe(first);
    expect(fakes.players[0]?.source).toEqual({ uri: second });
    expect(fakes.players[0]?.log).toContain("replace");
  });

  it("keeps the rate for clips loaded later", async () => {
    const player = createExpoAudioPlayer();
    player.setRate(1.25); // before any clip: remembered
    await player.load(clip(1));
    expect(fakes.players[0]?.rates.at(-1)).toBe(1.25);
    player.setRate(0.75);
    expect(fakes.players[0]?.rates.at(-1)).toBe(0.75);
    await player.load(clip(2));
    expect(fakes.players[0]?.rates.at(-1)).toBe(0.75);
  });

  it("reports the end of a clip once, from didJustFinish", async () => {
    const player = createExpoAudioPlayer();
    const ended = vi.fn();
    player.onEnded(ended);
    await player.load(clip(1));
    fakes.players[0]?.emit({ didJustFinish: false });
    expect(ended).not.toHaveBeenCalled();
    fakes.players[0]?.emit({ didJustFinish: true });
    fakes.players[0]?.emit({ didJustFinish: true });
    expect(ended).toHaveBeenCalledTimes(1);
    await player.load(clip(2)); // a new clip can end again
    fakes.players[0]?.emit({ didJustFinish: true });
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it("lets the latest load win when an earlier one is still writing, and removes only its own file", async () => {
    const player = createExpoAudioPlayer();
    let releaseFirst: () => void = () => undefined;
    fakes.hold.beforeWrite = (content) =>
      content[0] === 1 ? new Promise<void>((resolve) => (releaseFirst = resolve)) : Promise.resolve();
    const first = player.load(clip(1));
    await player.load(clip(2));
    const second = [...fakes.files.keys()].find((uri) => [...fakes.files.get(uri)!][0] === 2)!;
    await player.play();
    expect(fakes.players[0]?.source).toEqual({ uri: second });
    expect(fakes.players[0]?.playing).toBe(true);

    releaseFirst();
    await first;
    // The slow, superseded clip neither stops the newer one nor takes its place or its file.
    expect(fakes.players[0]?.source).toEqual({ uri: second });
    expect(fakes.players[0]?.playing).toBe(true);
    expect(fakes.files.has(second)).toBe(true);
    expect(fakes.files.size).toBe(1);
  });

  it("releases the player and deletes the file on dispose", async () => {
    const player = createExpoAudioPlayer();
    const ended = vi.fn();
    player.onEnded(ended);
    await player.load(clip(1));
    player.dispose();
    expect(fakes.files.size).toBe(0);
    expect(fakes.players[0]?.removed).toBe(true);
    expect(fakes.players[0]?.listenerRemoved).toBe(true);
    fakes.players[0]?.emit({ didJustFinish: true });
    expect(ended).not.toHaveBeenCalled();
  });

  it("does nothing once disposed", async () => {
    const player = createExpoAudioPlayer();
    player.dispose();
    await player.load(clip(1));
    expect(fakes.files.size).toBe(0);
    expect(fakes.players).toHaveLength(0);
  });
});
