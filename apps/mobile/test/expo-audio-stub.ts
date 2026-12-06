// expo-audio binds to the native module host (expo-modules-core). Under jsdom
// there is nothing to play: a silent player that remembers what it was told,
// so importing the reader never needs the native host. Tests that care about
// playback inject their own player (StoryReader's `createPlayer`) or vi.mock
// this module (audioPlayer.test.ts).
export interface StubAudioStatus {
  didJustFinish: boolean;
}

export class StubAudioPlayer {
  playing = false;
  playbackRate = 1;
  shouldCorrectPitch = true;
  source: unknown = null;
  play() {
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  replace(source: unknown) {
    this.source = source;
  }
  setPlaybackRate(rate: number) {
    this.playbackRate = rate;
  }
  addListener(_event: string, _listener: (status: StubAudioStatus) => void) {
    return { remove() {} };
  }
  remove() {}
}

export function createAudioPlayer(source?: unknown): StubAudioPlayer {
  const player = new StubAudioPlayer();
  player.source = source ?? null;
  return player;
}
