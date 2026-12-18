import type { ReadAloudPlayer, SnapshotHost } from "@vjt/core";

import { createHtmlAudioPlayer } from "../reader/audioPlayer.ts";

/**
 * How the web shows a Mined Sentence's media (issue #151, ADR 0019). The routes
 * need the bearer header, so the bytes are fetched through the API client and
 * only then become something the page can load:
 *   - a Snapshot (WebP) becomes a Blob behind an object URL, revoked when the
 *     component that showed it goes away;
 *   - a Voice Clip (Opus in Ogg) plays through the Read Aloud audio element
 *     player, told the clip is `audio/ogg`.
 */
export const blobSnapshotHost: SnapshotHost = {
  create(bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
    return { url, release: () => URL.revokeObjectURL(url) };
  },
};

export function createVoiceClipPlayer(): ReadAloudPlayer {
  return createHtmlAudioPlayer("audio/ogg");
}
