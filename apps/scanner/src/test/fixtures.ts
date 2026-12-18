// Values the tests share: what Rust says about a capture's sound.

import type { AudioInfo } from "../ipc/types.ts";

/** 30 s of sound with a voice from 10 s to 12.4 s, drawn as 600 peaks. */
export function audioInfo(over: Partial<AudioInfo> = {}): AudioInfo {
  const peaks = Array.from({ length: 600 }, (_, i) => (i >= 200 && i < 248 ? 200 : 4));
  return {
    status: "recording",
    durationMs: 30_000,
    peaks,
    selection: { startMs: 10_000, endMs: 12_400 },
    ...over,
  };
}

/** A capture whose buffer was paused: no sound at all. */
export function silentAudio(status: AudioInfo["status"] = "paused"): AudioInfo {
  return { status, durationMs: 0, peaks: [], selection: null };
}
