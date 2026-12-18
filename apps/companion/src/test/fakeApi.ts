// A server API, blob URLs and an audio element for tests of the panel: answered by the test,
// with every call and every blob URL recorded.

import { vi } from "vitest";
import type { PanelAudio, BlobUrls } from "../panel.ts";
import type { DeleteResult, MediaResult, SentencesResult, ServerApi } from "../serverApi.ts";

export interface FakeApi extends ServerApi {
  listMinedSentences: ReturnType<typeof vi.fn<ServerApi["listMinedSentences"]>>;
  snapshot: ReturnType<typeof vi.fn<ServerApi["snapshot"]>>;
  voiceClip: ReturnType<typeof vi.fn<ServerApi["voiceClip"]>>;
  deleteMinedSentence: ReturnType<typeof vi.fn<ServerApi["deleteMinedSentence"]>>;
}

export const bytes = (...values: number[]): MediaResult => ({ status: "ok", bytes: new Uint8Array(values).buffer as ArrayBuffer });

export function fakeApi(answers: {
  sentences?: SentencesResult;
  snapshot?: MediaResult;
  voiceClip?: MediaResult;
  delete?: DeleteResult;
} = {}): FakeApi {
  return {
    listMinedSentences: vi.fn(async () => answers.sentences ?? { status: "ok", sentences: [], total: 0 }),
    snapshot: vi.fn(async () => answers.snapshot ?? bytes(1, 2, 3)),
    voiceClip: vi.fn(async () => answers.voiceClip ?? bytes(4, 5, 6)),
    deleteMinedSentence: vi.fn(async () => answers.delete ?? { status: "ok" }),
  };
}

export interface FakeBlobUrls extends BlobUrls {
  /** Blob URLs made and not yet given back. */
  live: Set<string>;
  made: string[];
  revoked: string[];
}

export function fakeBlobUrls(): FakeBlobUrls {
  let n = 0;
  const urls: FakeBlobUrls = {
    live: new Set(),
    made: [],
    revoked: [],
    create() {
      const url = `blob:https://marumori.io/fake-${++n}`;
      urls.live.add(url);
      urls.made.push(url);
      return url;
    },
    revoke(url) {
      urls.live.delete(url);
      urls.revoked.push(url);
    },
  };
  return urls;
}

export interface FakeAudio extends PanelAudio {
  url: string;
  playing: boolean;
  end(): void;
}

export function fakeAudioFactory(options: { failToPlay?: boolean } = {}) {
  const made: FakeAudio[] = [];
  const create = (url: string): FakeAudio => {
    let ended: () => void = () => undefined;
    const audio: FakeAudio = {
      url,
      playing: false,
      async play() {
        if (options.failToPlay) throw new Error("cannot play");
        audio.playing = true;
      },
      pause() {
        audio.playing = false;
      },
      onEnded(listener) {
        ended = listener;
      },
      end() {
        audio.playing = false;
        ended();
      },
    };
    made.push(audio);
    return audio;
  };
  return { create, made };
}
