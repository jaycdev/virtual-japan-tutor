import { act, renderHook, waitFor } from "@testing-library/react";
import { createApiClient } from "@vjt/api-client";
import { createElement, useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { InterfaceLanguageProvider } from "../i18n/context.ts";
import type { KeyValueStore } from "../firstRun.ts";
import type { InterfaceLanguage } from "../i18n/language.ts";
import {
  READ_ALOUD_SPEED_STORAGE_KEY,
  nextReadAloudSpeed,
  parseReadAloudSpeed,
  useReadAloud,
  type ReadAloudPlayer,
} from "./useReadAloud.ts";

const STORY = { id: "st-1", title: "がっこうの 一日", sentenceCount: 3 };
/** The same Story with no title to read: whole-Story playback starts at the first sentence. */
const UNTITLED = { ...STORY, title: "" };

/** The clip a fake server returns: its own label, so the player can say what it was given. */
const clipOf = (label: string) => new TextEncoder().encode(label).buffer as ArrayBuffer;
const labelOf = (audio: ArrayBuffer) => new TextDecoder().decode(audio);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A player that records what it was told and lets a test end the current clip. */
function fakePlayer() {
  let onEnded: (() => void) | null = null;
  const player = {
    loaded: [] as string[],
    events: [] as string[],
    rate: 1,
    disposed: 0,
    playing: false,
    failPlay: false,
    async load(audio: ArrayBuffer) {
      player.loaded.push(labelOf(audio));
      player.events.push(`load:${labelOf(audio)}`);
    },
    async play() {
      if (player.failPlay) throw new Error("NotAllowedError");
      player.playing = true;
      player.events.push("play");
    },
    pause() {
      player.playing = false;
      player.events.push("pause");
    },
    setRate(rate: number) {
      player.rate = rate;
    },
    onEnded(cb: () => void) {
      onEnded = cb;
    },
    dispose() {
      player.disposed += 1;
    },
    /** The current clip plays to its end. */
    finish() {
      player.playing = false;
      onEnded?.();
    },
  };
  return player satisfies ReadAloudPlayer & Record<string, unknown>;
}

interface ServerOptions {
  /** `null` = speech task has no provider; `"fail"` = /ai-tasks errors. */
  speechProvider?: string | null | "fail";
  /** Per-clip overrides, keyed `title` or the sentence index. */
  clipResponses?: Record<string, () => Response | Promise<Response>>;
}

function fakeServer(opts: ServerOptions = {}) {
  const requests: string[] = [];
  const pending: Record<string, (r: Response) => void> = {};
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      requests.push(path);
      if (path === "/ai-tasks") {
        if (opts.speechProvider === "fail") return json(500, { code: "internal", message: "boom" });
        return json(200, [
          { task: "story", providerId: "p1" },
          { task: "speech", providerId: opts.speechProvider === undefined ? "p1" : opts.speechProvider },
        ]);
      }
      const title = path === "/stories/st-1/title/audio";
      const m = path.match(/^\/stories\/st-1\/sentences\/(\d+)\/audio$/);
      if (!title && !m) return json(404, { code: "not_found", message: "not found" });
      const key = title ? "title" : (m as RegExpMatchArray)[1]!;
      const override = opts.clipResponses?.[key];
      if (override) return override();
      return new Response(clipOf(key), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    },
  });
  return { client, requests, pending };
}

const audioRequests = (requests: string[]) => requests.filter((p) => p.endsWith("/audio"));

function memoryStorage(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: async (key: string) => data[key] ?? null,
    setItem: async (key: string, value: string) => {
      data[key] = value;
    },
  };
}

interface HarnessOptions extends ServerOptions {
  storage?: KeyValueStore;
  initialSelected?: number | null;
  language?: InterfaceLanguage;
  gapMs?: number;
  story?: typeof STORY;
}

async function mountReadAloud(opts: HarnessOptions = {}) {
  const server = fakeServer(opts);
  const player = fakePlayer();
  const storage = opts.storage ?? memoryStorage();
  const selections: (number | null)[] = [];
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      InterfaceLanguageProvider,
      { language: opts.language ?? "en", setLanguage: () => undefined },
      children,
    );
  const hook = renderHook(
    () => {
      const [selected, setSelectedState] = useState<number | null>(opts.initialSelected ?? null);
      const setSelected = (i: number | null) => {
        selections.push(i);
        setSelectedState(i);
      };
      const view = useReadAloud({
        client: server.client,
        story: opts.story ?? STORY,
        selected,
        setSelected,
        createPlayer: () => player,
        storage,
        gapMs: opts.gapMs ?? 0,
      });
      return { ...view, selected, learnerSelects: setSelectedState };
    },
    { wrapper },
  );
  await waitFor(() => expect(hook.result.current.available).toBe(opts.speechProvider === null ? false : true));
  return { ...server, player, storage, selections, hook, view: () => hook.result.current };
}

/** Let the clip loads, the (zero-length) gaps and effects settle. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
const finishClip = async (player: { finish(): void }) => {
  await act(async () => {
    player.finish();
  });
};

describe("speed", () => {
  it("offers 0.75, 1 and 1.25, defaulting to 1 for anything else", () => {
    expect(parseReadAloudSpeed("0.75")).toBe(0.75);
    expect(parseReadAloudSpeed("1.25")).toBe(1.25);
    expect(parseReadAloudSpeed(null)).toBe(1);
    expect(parseReadAloudSpeed("2")).toBe(1);
    expect(parseReadAloudSpeed("fast")).toBe(1);
  });

  it("cycles 0.75 → 1 → 1.25 → 0.75", () => {
    expect(nextReadAloudSpeed(0.75)).toBe(1);
    expect(nextReadAloudSpeed(1)).toBe(1.25);
    expect(nextReadAloudSpeed(1.25)).toBe(0.75);
  });
});

describe("useReadAloud: availability", () => {
  it("is available once the speech task has a provider", async () => {
    const { view } = await mountReadAloud();
    expect(view().available).toBe(true);
    expect(view().state).toEqual({ status: "idle" });
  });

  it("is not available while the speech task has no provider", async () => {
    const { view, requests } = await mountReadAloud({ speechProvider: null });
    expect(view().available).toBe(false);
    expect(audioRequests(requests)).toEqual([]);
  });

  it("stays available when the assignments cannot be read, until a 409 says otherwise", async () => {
    const { view } = await mountReadAloud({
      speechProvider: "fail",
      clipResponses: { "0": () => json(409, { code: "speech_not_assigned", message: "no speech provider" }) },
    });
    expect(view().available).toBe(true);
    await act(async () => view().playSentence(0));
    await settle();
    expect(view().available).toBe(false);
    expect(view().state).toEqual({ status: "unavailable" });
  });

  it("goes unavailable when a clip is refused with speech_not_assigned", async () => {
    const { view, player } = await mountReadAloud({
      clipResponses: { "1": () => json(409, { code: "speech_not_assigned", message: "no speech provider" }) },
    });
    await act(async () => view().playSentence(1));
    await settle();
    expect(view().state).toEqual({ status: "unavailable" });
    expect(view().available).toBe(false);
    expect(player.loaded).toEqual([]);
  });
});

describe("useReadAloud: one sentence", () => {
  it("fetches the sentence's clip and plays it once", async () => {
    const { view, player, requests } = await mountReadAloud();
    await act(async () => view().playSentence(1));
    await settle();

    expect(audioRequests(requests)).toEqual(["/stories/st-1/sentences/1/audio"]);
    expect(player.loaded).toEqual(["1"]);
    expect(player.playing).toBe(true);
    expect(view().state).toEqual({ status: "playing", mode: "sentence", index: 1 });

    await finishClip(player);
    expect(view().state).toEqual({ status: "idle" });
    expect(audioRequests(requests)).toHaveLength(1);
  });

  it("does not move the selection", async () => {
    const { view, selections } = await mountReadAloud({ initialSelected: 2 });
    await act(async () => view().playSentence(1));
    await settle();
    expect(selections).toEqual([]);
  });

  it("shows loading until the clip is ready", async () => {
    let release: (r: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const { view } = await mountReadAloud({ clipResponses: { "0": () => slow } });
    await act(async () => view().playSentence(0));
    expect(view().state).toEqual({ status: "loading", mode: "sentence", index: 0 });
    await act(async () => release(new Response(clipOf("0"), { status: 200 })));
    await settle();
    expect(view().state.status).toBe("playing");
  });
});

describe("useReadAloud: the whole Story", () => {
  it("starts with the title when nothing is selected, then reads each sentence, selecting it", async () => {
    const { view, player, selections } = await mountReadAloud();
    await act(async () => view().playStory());
    await settle();

    expect(player.loaded).toEqual(["title"]);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: null });
    // The title selects nothing.
    expect(selections).toEqual([null]);

    await finishClip(player);
    await settle();
    expect(player.loaded).toEqual(["title", "0"]);
    expect(view().selected).toBe(0);

    await finishClip(player);
    await settle();
    await finishClip(player);
    await settle();
    expect(player.loaded).toEqual(["title", "0", "1", "2"]);
    expect(view().selected).toBe(2);

    await finishClip(player);
    await settle();
    expect(view().state).toEqual({ status: "idle" });
    // The selection stays on the last sentence read.
    expect(view().selected).toBe(2);
  });

  it("starts from the title, not from the selected sentence", async () => {
    const { view, player, selections } = await mountReadAloud({ initialSelected: 1 });
    await act(async () => view().playStory());
    await settle();
    expect(player.loaded).toEqual(["title"]);
    expect(selections).toEqual([null]);
    await finishClip(player);
    await settle();
    expect(player.loaded).toEqual(["title", "0"]);
  });

  it("starts at the first sentence when the Story has no title", async () => {
    const { view, player } = await mountReadAloud({ story: { ...STORY, title: "" } });
    await act(async () => view().playStory());
    await settle();
    expect(player.loaded).toEqual(["0"]);
  });

  it("waits the gap between clips", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { view, player } = await mountReadAloud({ gapMs: 300, story: UNTITLED });
      await act(async () => view().playStory());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(player.loaded).toEqual(["0"]);

      await finishClip(player);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(299);
      });
      expect(player.loaded).toEqual(["0"]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2);
      });
      expect(player.loaded).toEqual(["0", "1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fetches the next clip while the current one plays, and keeps no more than that", async () => {
    const { view, player, requests } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();
    // Sentence 0 is playing; sentence 1 is already on its way, 2 is not.
    expect(audioRequests(requests)).toEqual([
      "/stories/st-1/sentences/0/audio",
      "/stories/st-1/sentences/1/audio",
    ]);

    await finishClip(player);
    await settle();
    expect(audioRequests(requests)).toEqual([
      "/stories/st-1/sentences/0/audio",
      "/stories/st-1/sentences/1/audio",
      "/stories/st-1/sentences/2/audio",
    ]);
    // The prefetched clip was used, not fetched again.
    expect(player.loaded).toEqual(["0", "1"]);
  });

  it("does not prefetch past the last sentence", async () => {
    const { view, requests } = await mountReadAloud({ initialSelected: 1, story: UNTITLED });
    await act(async () => view().next());
    await settle();
    expect(audioRequests(requests)).toEqual(["/stories/st-1/sentences/2/audio"]);
  });

  it("jumps to a sentence the Learner selects during playback", async () => {
    const { view, player } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();

    await act(async () => view().learnerSelects(2));
    await settle();
    expect(player.loaded).toEqual(["0", "2"]);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 2 });
    // Its own selection of the playing sentence does not make it jump again.
    expect(player.loaded).toHaveLength(2);
  });

  it("jumps to a sentence selected while the title plays", async () => {
    const { view, player } = await mountReadAloud();
    await act(async () => view().playStory());
    await settle();
    await act(async () => view().learnerSelects(1));
    await settle();
    expect(player.loaded).toEqual(["title", "1"]);
  });

  it("does not start playing because a sentence was selected", async () => {
    const { view, player, requests } = await mountReadAloud();
    await act(async () => view().learnerSelects(1));
    await settle();
    expect(player.loaded).toEqual([]);
    expect(audioRequests(requests)).toEqual([]);
  });

  it("ignores a selection made after the Story finished", async () => {
    const { view, player } = await mountReadAloud({ initialSelected: 1, story: UNTITLED });
    await act(async () => view().next());
    await settle();
    await finishClip(player);
    await settle();
    await act(async () => view().learnerSelects(0));
    await settle();
    expect(player.loaded).toEqual(["2"]);
  });
});

describe("useReadAloud: pause, resume, next and previous", () => {
  it("pauses and resumes the clip that was playing", async () => {
    const { view, player } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();

    await act(async () => view().pause());
    expect(player.playing).toBe(false);
    expect(view().state).toEqual({ status: "paused", mode: "story", index: 0 });

    await act(async () => view().resume());
    await settle();
    expect(player.playing).toBe(true);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 0 });
    // Resuming does not load the clip again.
    expect(player.loaded).toEqual(["0"]);
  });

  it("pausing in the gap resumes with the next clip", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { view, player } = await mountReadAloud({ gapMs: 300, story: UNTITLED });
      await act(async () => view().playStory());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      await finishClip(player);
      await act(async () => view().pause());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(player.loaded).toEqual(["0"]);

      await act(async () => view().resume());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(player.loaded).toEqual(["0", "1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pausing while a clip is still loading plays it from the start on resume", async () => {
    let release: (r: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    let asked = 0;
    const { view, player } = await mountReadAloud({
      story: UNTITLED,
      clipResponses: { "0": () => (asked++ === 0 ? slow : new Response(clipOf("0"), { status: 200 })) },
    });
    await act(async () => view().playStory());
    await act(async () => view().pause());
    await act(async () => release(new Response(clipOf("0"), { status: 200 })));
    await settle();
    expect(player.loaded).toEqual([]);
    expect(view().state.status).toBe("paused");

    await act(async () => view().resume());
    await settle();
    expect(player.loaded).toEqual(["0"]);
    expect(view().state.status).toBe("playing");
  });

  it("next moves playback to the following sentence and selects it", async () => {
    const { view, player } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();
    await act(async () => view().next());
    await settle();
    expect(player.loaded).toEqual(["0", "1"]);
    expect(view().selected).toBe(1);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 1 });
  });

  it("previous moves back, and restarts the first sentence of a Story with no title", async () => {
    const { view, player } = await mountReadAloud({ initialSelected: 0, story: UNTITLED });
    await act(async () => view().next());
    await settle();
    await act(async () => view().prev());
    await settle();
    await act(async () => view().prev());
    await settle();
    expect(player.loaded).toEqual(["1", "0", "0"]);
    expect(view().selected).toBe(0);
  });

  it("previous at the first sentence goes back to the title", async () => {
    const { view, player } = await mountReadAloud();
    await act(async () => view().playStory());
    await settle();
    await finishClip(player);
    await settle();
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 0 });

    await act(async () => view().prev());
    await settle();
    expect(player.loaded).toEqual(["title", "0", "title"]);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: null });
    // And from the title it stays on the title.
    await act(async () => view().prev());
    await settle();
    expect(player.loaded).toEqual(["title", "0", "title", "title"]);
  });

  it("toggle plays from the top, pauses while busy, and resumes where it paused", async () => {
    const { view, player } = await mountReadAloud();
    expect(view().busy).toBe(false);
    await act(async () => view().toggle());
    await settle();
    expect(player.loaded).toEqual(["title"]);
    expect(view().busy).toBe(true);

    await act(async () => view().toggle());
    expect(view().state.status).toBe("paused");
    expect(view().busy).toBe(false);

    await act(async () => view().toggle());
    await settle();
    expect(view().state).toEqual({ status: "playing", mode: "story", index: null });
    expect(player.loaded).toEqual(["title"]);
    expect(view().busy).toBe(true);
  });

  it("next at the last sentence changes nothing", async () => {
    const { view, player } = await mountReadAloud({ initialSelected: 1, story: UNTITLED });
    await act(async () => view().next());
    await settle();
    await act(async () => view().next());
    await settle();
    expect(player.loaded).toEqual(["2"]);
  });

  it("next from the title goes to the first sentence", async () => {
    const { view, player } = await mountReadAloud();
    await act(async () => view().playStory());
    await settle();
    await act(async () => view().next());
    await settle();
    expect(player.loaded).toEqual(["title", "0"]);
  });

  it("next and previous when idle start from the selected sentence", async () => {
    const { view, player } = await mountReadAloud({ initialSelected: 1 });
    await act(async () => view().next());
    await settle();
    expect(player.loaded).toEqual(["2"]);
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 2 });

    const second = await mountReadAloud({ initialSelected: 1 });
    await act(async () => second.view().prev());
    await settle();
    expect(second.player.loaded).toEqual(["0"]);
  });

  it("stop silences the player and goes idle, dropping what was queued", async () => {
    const { view, player } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();
    await act(async () => view().stop());
    expect(view().state).toEqual({ status: "idle" });
    expect(player.playing).toBe(false);

    // A stale ending from the old clip starts nothing.
    await finishClip(player);
    await settle();
    expect(player.loaded).toEqual(["0"]);
  });

  it("stops and disposes the player on unmount", async () => {
    const { view, player, hook } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();
    hook.unmount();
    expect(player.playing).toBe(false);
    expect(player.disposed).toBe(1);
  });
});

describe("useReadAloud: speed", () => {
  it("starts at 1× and applies a change to the clip that is playing and to the next", async () => {
    const { view, player } = await mountReadAloud({ story: UNTITLED });
    expect(view().speed).toBe(1);
    await act(async () => view().playStory());
    await settle();
    expect(player.rate).toBe(1);

    await act(async () => view().setSpeed(1.25));
    expect(view().speed).toBe(1.25);
    expect(player.rate).toBe(1.25);

    await finishClip(player);
    await settle();
    expect(player.rate).toBe(1.25);
  });

  it("saves the speed on this device and reads it back", async () => {
    const storage = memoryStorage();
    const first = await mountReadAloud({ storage });
    await act(async () => first.view().setSpeed(0.75));
    expect(storage.data[READ_ALOUD_SPEED_STORAGE_KEY]).toBe("0.75");

    const second = await mountReadAloud({ storage });
    await waitFor(() => expect(second.view().speed).toBe(0.75));
    await act(async () => second.view().playSentence(0));
    await settle();
    expect(second.player.rate).toBe(0.75);
  });

  it("keeps the speed for this visit when the device will not save it", async () => {
    const storage = {
      getItem: async () => null,
      setItem: async () => {
        throw new Error("denied");
      },
    };
    const { view } = await mountReadAloud({ storage });
    await act(async () => view().setSpeed(1.25));
    expect(view().speed).toBe(1.25);
  });

  it("falls back to 1× when the saved value is not one of the speeds", async () => {
    const { view } = await mountReadAloud({ storage: memoryStorage({ [READ_ALOUD_SPEED_STORAGE_KEY]: "3" }) });
    await settle();
    expect(view().speed).toBe(1);
  });
});

describe("useReadAloud: errors", () => {
  it("stops the Story on a failed clip and shows the server's message with a Retry", async () => {
    const { view, player, selections } = await mountReadAloud({
      story: UNTITLED,
      clipResponses: {
        "1": () => json(502, { code: "speech_rate_limited", message: "The speech provider is busy" }),
      },
    });
    await act(async () => view().playStory());
    await settle();
    await finishClip(player);
    await settle();

    expect(view().state).toEqual({ status: "error", message: "The speech provider is busy" });
    expect(player.playing).toBe(false);
    expect(view().available).toBe(true);
    // The Learner stays where playback had got to: the sentence that failed.
    expect(selections.at(-1)).toBe(1);
    // Nothing after the failed clip was started or fetched on its own.
    await settle();
    expect(player.loaded).toEqual(["0"]);
  });

  it("renders the error in the Interface Language, by code", async () => {
    const { view } = await mountReadAloud({
      language: "ja",
      clipResponses: { "0": () => json(502, { code: "speech_timeout", message: "timed out" }) },
    });
    await act(async () => view().playSentence(0));
    await settle();
    expect(view().state).toEqual({ status: "error", message: "音声のAIプロバイダーの応答が遅すぎます" });
  });

  it("maps every speech code to its own line", async () => {
    const codes = [
      "speech_auth",
      "speech_unsupported",
      "speech_rate_limited",
      "speech_timeout",
      "speech_unreachable",
      "speech_rejected",
      "speech_failed",
    ];
    const lines = new Set<string>();
    for (const code of codes) {
      const { view } = await mountReadAloud({
        language: "ja",
        clipResponses: { "0": () => json(502, { code, message: "server words" }) },
      });
      await act(async () => view().playSentence(0));
      await settle();
      const state = view().state;
      expect(state.status).toBe("error");
      lines.add(state.status === "error" ? state.message : "");
    }
    expect(lines.size).toBe(codes.length);
    expect(lines.has("server words")).toBe(false);
  });

  it("reports an unreachable server", async () => {
    const { view } = await mountReadAloud({
      clipResponses: {
        "0": () => {
          throw new TypeError("network down");
        },
      },
    });
    await act(async () => view().playSentence(0));
    await settle();
    expect(view().state).toEqual({ status: "error", message: "Cannot reach the server" });
  });

  it("reports a clip the browser refuses to play", async () => {
    const { view, player } = await mountReadAloud();
    player.failPlay = true;
    await act(async () => view().playSentence(0));
    await settle();
    expect(view().state).toEqual({ status: "error", message: "Read Aloud could not play this sentence" });
  });

  it("retry tries the failed clip again, once, and carries on with the Story", async () => {
    let failures = 1;
    const { view, player, requests } = await mountReadAloud({
      initialSelected: 0,
      story: UNTITLED,
      clipResponses: {
        "1": () =>
          failures-- > 0
            ? json(502, { code: "speech_failed", message: "The speech provider failed" })
            : new Response(clipOf("1"), { status: 200 }),
      },
    });
    await act(async () => view().next());
    await settle();
    expect(view().state.status).toBe("error");
    // No automatic retries.
    expect(audioRequests(requests).filter((p) => p.endsWith("/1/audio"))).toHaveLength(1);

    await act(async () => view().retry());
    await settle();
    expect(view().state).toEqual({ status: "playing", mode: "story", index: 1 });
    expect(player.loaded).toEqual(["1"]);

    await finishClip(player);
    await settle();
    expect(player.loaded).toEqual(["1", "2"]);
  });

  it("a failed prefetch shows its error only when that clip is reached", async () => {
    const { view, player, requests } = await mountReadAloud({
      story: UNTITLED,
      clipResponses: { "1": () => json(502, { code: "speech_failed", message: "The speech provider failed" }) },
    });
    await act(async () => view().playStory());
    await settle();
    expect(view().state.status).toBe("playing");

    await finishClip(player);
    await settle();
    expect(view().state).toEqual({ status: "error", message: "The speech provider failed" });
    // The attempt that failed was the prefetch; reaching the clip did not repeat it.
    expect(audioRequests(requests).filter((p) => p.endsWith("/1/audio"))).toHaveLength(1);
  });

  it("selecting another sentence after an error does not restart playback", async () => {
    const { view, player } = await mountReadAloud({
      story: UNTITLED,
      clipResponses: { "0": () => json(502, { code: "speech_failed", message: "The speech provider failed" }) },
    });
    await act(async () => view().playStory());
    await settle();
    expect(view().state.status).toBe("error");
    await act(async () => view().learnerSelects(2));
    await settle();
    expect(view().state.status).toBe("error");
    expect(player.loaded).toEqual([]);
  });
});

describe("useReadAloud: Weak Signals", () => {
  it("never asks the server for anything but audio and assignments", async () => {
    const { view, player, requests } = await mountReadAloud({ story: UNTITLED });
    await act(async () => view().playStory());
    await settle();
    await finishClip(player);
    await settle();
    expect(requests.every((p) => p === "/ai-tasks" || p.endsWith("/audio"))).toBe(true);
  });
});
