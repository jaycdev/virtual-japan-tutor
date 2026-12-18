import type { ReadAloudPlayer } from "@vjt/core";

/**
 * The web Read Aloud player (issue #143): one HTMLAudioElement, fed a clip at a
 * time. Each clip becomes a Blob behind an object URL, which is revoked as soon
 * as the next clip replaces it (and on dispose), so no clip outlives its turn.
 * The rate is kept on the element's default too, since loading a new source
 * resets `playbackRate` to the default. Read Aloud clips are MP3; a Mined
 * Sentence's Voice Clip is Opus in Ogg (ADR 0019), which Chromium and Firefox
 * play natively, so the caller says which one it feeds.
 */
export function createHtmlAudioPlayer(mimeType = "audio/mpeg"): ReadAloudPlayer {
  const audio = new Audio();
  let url: string | null = null;
  let rate = 1;
  let onEnded: (() => void) | null = null;
  let disposed = false;

  const release = () => {
    if (url !== null) URL.revokeObjectURL(url);
    url = null;
  };

  audio.addEventListener("ended", () => {
    if (!disposed) onEnded?.();
  });

  return {
    load(clip) {
      release();
      url = URL.createObjectURL(new Blob([clip], { type: mimeType }));
      audio.src = url;
      audio.defaultPlaybackRate = rate;
      audio.playbackRate = rate;
      return new Promise<void>((resolve, reject) => {
        const settle = (error?: Error) => {
          audio.removeEventListener("canplay", onReady);
          audio.removeEventListener("error", onFail);
          if (error) reject(error);
          else resolve();
        };
        const onReady = () => settle();
        const onFail = () => settle(new Error("The audio could not be decoded"));
        audio.addEventListener("canplay", onReady);
        audio.addEventListener("error", onFail);
        audio.load();
      });
    },
    play: () => audio.play(),
    pause: () => audio.pause(),
    setRate(next) {
      rate = next;
      audio.defaultPlaybackRate = next;
      audio.playbackRate = next;
    },
    onEnded(callback) {
      onEnded = callback;
    },
    dispose() {
      disposed = true;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      release();
    },
  };
}
