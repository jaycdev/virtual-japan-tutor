import { createApiClient } from "@vjt/api-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReadAloudPlayer } from "./reader/useReadAloud.ts";
import { useDictationAudio, type DictationClip } from "./useDictationAudio.ts";

const clip = (sentenceIndex: number): DictationClip => ({ storyId: "s-1", sentenceIndex });

function harness({ blocked = false } = {}) {
  const requests: { index: string; signal: AbortSignal; reply(status?: number): void }[] = [];
  const fetchImpl = vi.fn(
    (input: Request) =>
      new Promise<Response>((resolve) => {
        const index = /sentences\/(\d+)\/audio/.exec(input.url)![1]!;
        requests.push({
          index,
          signal: input.signal,
          reply: (status = 200) =>
            resolve(
              status === 200
                ? new Response(new TextEncoder().encode(index), { status })
                : new Response(JSON.stringify({ code: "speech_failed", message: "No audio." }), {
                    status,
                    headers: { "content-type": "application/json" },
                  }),
            ),
        });
      }),
  );
  const client = createApiClient({ baseUrl: "http://x", fetch: fetchImpl as unknown as typeof fetch });
  // What was heard, as "clip@rate".
  const heard: string[] = [];
  let loaded = "";
  let rate = 1;
  const player: ReadAloudPlayer & { disposed: boolean; pauses: number } = {
    disposed: false,
    pauses: 0,
    load: async (audio) => {
      loaded = new TextDecoder().decode(audio);
    },
    play: async () => {
      if (blocked) throw new Error("NotAllowedError");
      heard.push(`${loaded}@${rate}`);
    },
    pause() {
      player.pauses += 1;
    },
    setRate: (next) => {
      rate = next;
    },
    onEnded: () => undefined,
    dispose() {
      player.disposed = true;
    },
  };
  const hook = renderHook(
    ({ current, next }: { current: number; next: number | null }) =>
      useDictationAudio({
        client,
        current: clip(current),
        next: next === null ? null : clip(next),
        createPlayer: () => player,
      }),
    { initialProps: { current: 0, next: 1 as number | null } },
  );
  const request = (index: number) => requests.filter((r) => r.index === String(index)).at(-1)!;
  const reply = (index: number, status?: number) => act(async () => request(index).reply(status));
  return { ...hook, requests, request, reply, heard, player };
}

describe("useDictationAudio", () => {
  it("asks for the current and next clip only, and plays the current one", async () => {
    const h = harness();
    await waitFor(() => expect(h.requests.map((r) => r.index).sort()).toEqual(["0", "1"]));
    await h.reply(0);
    await h.reply(1);
    await waitFor(() => expect(h.heard).toEqual(["0@1"]));

    await act(async () => h.result.current.playSlowly());
    await act(async () => h.result.current.play());
    expect(h.heard).toEqual(["0@1", "0@0.75", "0@1"]);
    expect(h.requests).toHaveLength(2);

    await act(async () => h.rerender({ current: 1, next: 2 }));
    await waitFor(() => expect(h.heard.at(-1)).toBe("1@1"));
    expect(h.requests.map((r) => r.index).sort()).toEqual(["0", "1", "2"]);
  });

  it("does not play a clip that arrives after its sentence has gone", async () => {
    const h = harness();
    await waitFor(() => expect(h.requests).toHaveLength(2));
    await act(async () => h.rerender({ current: 1, next: null }));
    expect(h.request(0).signal.aborted).toBe(true);
    await h.reply(0);
    expect(h.heard).toEqual([]);
    await h.reply(1);
    await waitFor(() => expect(h.heard).toEqual(["1@1"]));
  });

  it("does not play after stop, and releases everything on unmount", async () => {
    const h = harness();
    await waitFor(() => expect(h.requests).toHaveLength(2));
    act(() => h.result.current.stop());
    await h.reply(0);
    expect(h.heard).toEqual([]);
    await act(async () => h.result.current.play());
    expect(h.heard).toEqual(["0@1"]);

    h.unmount();
    expect(h.player.disposed).toBe(true);
    expect(h.request(1).signal.aborted).toBe(true);
  });

  it("is no longer loading after a stop before the clip has settled, and Play again works", async () => {
    const h = harness();
    await waitFor(() => expect(h.requests).toHaveLength(2));
    act(() => h.result.current.stop());
    expect(h.result.current.loading).toBe(false);
    await h.reply(0);
    expect(h.result.current.loading).toBe(false);
    await act(async () => h.result.current.play());
    expect(h.heard).toEqual(["0@1"]);

    // The same on the next sentence, after an earlier one had settled.
    await act(async () => h.rerender({ current: 1, next: 2 }));
    expect(h.result.current.loading).toBe(true);
    act(() => h.result.current.stop());
    expect(h.result.current.loading).toBe(false);
  });

  it("says why nothing was heard, and Play again asks again", async () => {
    const h = harness();
    await waitFor(() => expect(h.requests).toHaveLength(2));
    await h.reply(0, 502);
    await waitFor(() => expect(h.result.current.problem).toBe("No audio."));
    await act(async () => h.result.current.play());
    await h.reply(0);
    await waitFor(() => expect(h.heard).toEqual(["0@1"]));
    expect(h.result.current.problem).toBeNull();
  });

  it("shows a way to play when the browser blocks autoplay", async () => {
    const h = harness({ blocked: true });
    await waitFor(() => expect(h.requests).toHaveLength(2));
    await h.reply(0);
    await waitFor(() => expect(h.result.current.problem).toBe("The audio didn't start. Press Play again."));
    expect(h.result.current.loading).toBe(false);
  });
});
