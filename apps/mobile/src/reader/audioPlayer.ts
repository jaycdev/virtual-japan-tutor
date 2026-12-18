import type { ReadAloudPlayer } from "@vjt/core";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";

/** What the Read Aloud clip files are called: MP3. */
const READ_ALOUD_CLIP = { name: "read-aloud", extension: "mp3" };

/** The clip files of a Mined Sentence's Voice Clip: Opus in Ogg. */
export const VOICE_CLIP_FILE = { name: "voice-clip", extension: "ogg" };

/**
 * The Android Read Aloud player (issue #143): one expo-audio player fed a clip
 * at a time. expo-audio plays from a uri, so each clip's bytes are written to a
 * file in the cache directory, the player's source is replaced with it, and the
 * previous clip's file is deleted. `dispose` releases the player and deletes
 * the last file, so no clip outlives its turn.
 *
 * - Each clip gets its own file name, so replacing the source never writes
 *   over a file the player still has open.
 * - The rate is kept here and re-applied after every source replace, since a
 *   new source may reset it; pitch correction stays on (the library default).
 * - The latest `load` wins: one that was still writing its file when a newer
 *   one started leaves the player alone and deletes only its own file.
 * - `onEnded` comes from the player's status updates (`didJustFinish`), once
 *   per clip. A clip that was replaced or paused never reports it.
 * - Read Aloud clips are MP3. A Mined Sentence's Voice Clip is Opus in Ogg
 *   (ADR 0019, issue #151): the same player takes a `.ogg` file. Android's
 *   ExoPlayer (behind expo-audio) reads Ogg and decodes Opus with the
 *   platform's decoder, a format Android has played since 5.0; the extension
 *   only labels the file, ExoPlayer sniffs the container itself.
 */
export function createExpoAudioPlayer(clip: { name: string; extension: string } = READ_ALOUD_CLIP): ReadAloudPlayer {
  let player: AudioPlayer | null = null;
  let subscription: { remove(): void } | null = null;
  let current: File | null = null;
  let rate = 1;
  let onEnded: (() => void) | null = null;
  let finished = false;
  let disposed = false;
  let clips = 0;
  // The latest `load`: one that finds a newer one started while it was writing is
  // superseded, and only removes the file it made.
  let latestLoad = 0;

  const deleteQuietly = (file: File | null) => {
    try {
      if (file?.exists) file.delete();
    } catch {
      // A leftover cache file is harmless; the OS clears the cache.
    }
  };

  return {
    async load(audio) {
      if (disposed) return;
      const mine = ++latestLoad;
      const file = new File(Paths.cache, `${clip.name}-${Date.now()}-${++clips}.${clip.extension}`);
      file.create({ overwrite: true });
      await file.write(new Uint8Array(audio));
      if (disposed || mine !== latestLoad) {
        deleteQuietly(file);
        return;
      }
      finished = false;
      if (player === null) {
        player = createAudioPlayer({ uri: file.uri });
        subscription = player.addListener("playbackStatusUpdate", (status) => {
          if (disposed || !status.didJustFinish || finished) return;
          finished = true;
          onEnded?.();
        });
      } else {
        player.pause();
        player.replace({ uri: file.uri });
      }
      player.setPlaybackRate(rate);
      deleteQuietly(current);
      current = file;
    },
    play() {
      player?.play();
    },
    pause() {
      player?.pause();
    },
    setRate(next) {
      rate = next;
      player?.setPlaybackRate(next);
    },
    onEnded(callback) {
      onEnded = callback;
    },
    dispose() {
      disposed = true;
      subscription?.remove();
      subscription = null;
      try {
        player?.pause();
        player?.remove();
      } catch {
        // Already released.
      }
      player = null;
      deleteQuietly(current);
      current = null;
    },
  };
}
