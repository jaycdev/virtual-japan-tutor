// The web Read Aloud player against a stand-in for HTMLAudioElement: what it is
// given, what it frees, and when it reports an ended clip.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createHtmlAudioPlayer } from "./audioPlayer.ts";

class FakeAudio extends EventTarget {
  static last: FakeAudio;
  src = "";
  defaultPlaybackRate = 1;
  playbackRate = 1;
  paused = true;
  /** What `load()` does: report the clip ready, or broken. */
  outcome: "canplay" | "error" = "canplay";
  constructor() {
    super();
    FakeAudio.last = this;
  }
  load() {
    if (!this.src) return;
    queueMicrotask(() => this.dispatchEvent(new Event(this.outcome)));
  }
  async play() {
    this.paused = false;
  }
  pause() {
    this.paused = true;
  }
  removeAttribute() {
    this.src = "";
  }
}

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

describe("createHtmlAudioPlayer", () => {
  let created: string[];
  let revoked: string[];

  beforeEach(() => {
    created = [];
    revoked = [];
    vi.stubGlobal("Audio", FakeAudio);
    URL.createObjectURL = (blob: Blob) => {
      const url = `blob:clip-${created.length}`;
      created.push(`${url}:${blob.type}`);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("plays a clip as an MP3 blob once it can play", async () => {
    const player = createHtmlAudioPlayer();
    await player.load(bytes("clip"));
    expect(created).toEqual(["blob:clip-0:audio/mpeg"]);
    expect(FakeAudio.last.src).toBe("blob:clip-0");
    await player.play();
    expect(FakeAudio.last.paused).toBe(false);
    player.pause();
    expect(FakeAudio.last.paused).toBe(true);
  });

  it("plays a Voice Clip as an Ogg blob when asked for one", async () => {
    const player = createHtmlAudioPlayer("audio/ogg");
    await player.load(bytes("clip"));
    expect(created).toEqual(["blob:clip-0:audio/ogg"]);
  });

  it("revokes the old clip's URL when the next one replaces it, and on dispose", async () => {
    const player = createHtmlAudioPlayer();
    await player.load(bytes("one"));
    await player.load(bytes("two"));
    expect(revoked).toEqual(["blob:clip-0"]);
    player.dispose();
    expect(revoked).toEqual(["blob:clip-0", "blob:clip-1"]);
  });

  it("keeps the rate across clips", async () => {
    const player = createHtmlAudioPlayer();
    player.setRate(1.25);
    await player.load(bytes("one"));
    expect(FakeAudio.last.playbackRate).toBe(1.25);
    expect(FakeAudio.last.defaultPlaybackRate).toBe(1.25);
  });

  it("rejects a clip the browser cannot decode", async () => {
    const player = createHtmlAudioPlayer();
    const audio = FakeAudio.last;
    audio.outcome = "error";
    await expect(player.load(bytes("junk"))).rejects.toThrow();
  });

  it("reports an ended clip, until disposed", async () => {
    const player = createHtmlAudioPlayer();
    const ended = vi.fn();
    player.onEnded(ended);
    await player.load(bytes("one"));
    FakeAudio.last.dispatchEvent(new Event("ended"));
    expect(ended).toHaveBeenCalledTimes(1);
    player.dispose();
    FakeAudio.last.dispatchEvent(new Event("ended"));
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
