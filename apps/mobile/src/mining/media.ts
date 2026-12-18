import type { ReadAloudPlayer, SnapshotHost } from "@vjt/core";
import { File, Paths } from "expo-file-system";

import { createExpoAudioPlayer, VOICE_CLIP_FILE } from "../reader/audioPlayer.ts";

/**
 * How Android shows a Mined Sentence's media (issue #151, ADR 0019). The routes
 * need the bearer header, so the bytes are fetched through the API client and
 * only then become something the app can load:
 *   - a Snapshot (WebP) is written to its own file in the cache directory and
 *     drawn from that file's uri; the file is deleted when the component that
 *     showed it goes away (the OS clears the cache whatever happens);
 *   - a Voice Clip (Opus in Ogg) plays through the Read Aloud expo-audio
 *     player, fed `.ogg` files.
 */
let snapshots = 0;

const deleteQuietly = (file: File) => {
  try {
    if (file.exists) file.delete();
  } catch {
    // A leftover cache file is harmless; the OS clears the cache.
  }
};

export const fileSnapshotHost: SnapshotHost = {
  async create(bytes) {
    const file = new File(Paths.cache, `mined-snapshot-${Date.now()}-${++snapshots}.webp`);
    file.create({ overwrite: true });
    try {
      await file.write(new Uint8Array(bytes));
    } catch (error) {
      // A half-made file is of no use to anyone.
      deleteQuietly(file);
      throw error;
    }
    return { url: file.uri, release: () => deleteQuietly(file) };
  },
};

export function createVoiceClipPlayer(): ReadAloudPlayer {
  return createExpoAudioPlayer(VOICE_CLIP_FILE);
}
