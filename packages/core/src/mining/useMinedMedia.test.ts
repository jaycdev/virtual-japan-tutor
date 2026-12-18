import { act, renderHook, waitFor } from "@testing-library/react";
import { createApiClient } from "@vjt/api-client";
import { describe, expect, it } from "vitest";
import type { ReadAloudPlayer } from "../reader/useReadAloud.ts";
import { useMinedSnapshot, useMinedVoiceClips, useReadAloudExclusion, type ReadAloudAside, type SnapshotHost } from "./useMinedMedia.ts";

const ID_A = "00000000-0000-4000-8000-00000000000a";
const ID_B = "00000000-0000-4000-8000-00000000000b";

const bytesOf = (label: string) => new TextEncoder().encode(label).buffer as ArrayBuffer;
const labelOf = (audio: ArrayBuffer) => new TextDecoder().decode(audio);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A server for the two media routes: the bytes are the sentence id and the route, so a test can tell them apart. */
function fakeServer(over: { snapshot?: () => Response | Promise<Response>; voiceClip?: (id: string) => Response | Promise<Response> } = {}) {
  const requests: Array<{ path: string; signal: AbortSignal }> = [];
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      requests.push({ path, signal: req.signal });
      const snapshot = /^\/mining\/sentences\/([^/]+)\/snapshot$/.exec(path);
      if (snapshot) {
        return (await over.snapshot?.()) ?? new Response(bytesOf(`snapshot:${snapshot[1]}`), { headers: { "Content-Type": "image/webp" } });
      }
      const clip = /^\/mining\/sentences\/([^/]+)\/voice-clip$/.exec(path);
      if (clip) {
        const id = clip[1] as string;
        return (await over.voiceClip?.(id)) ?? new Response(bytesOf(`clip:${id}`), { headers: { "Content-Type": "audio/ogg" } });
      }
      return json(404, { code: "not_found", message: "not found" });
    },
  });
  return { client, requests };
}

describe("useMinedSnapshot", () => {
  function fakeHost() {
    const created: string[] = [];
    const released: string[] = [];
    const host: SnapshotHost = {
      create(bytes) {
        const url = `blob:${labelOf(bytes)}`;
        created.push(url);
        return { url, release: () => released.push(url) };
      },
    };
    return { host, created, released };
  }

  it("fetches the Snapshot bytes through the client and hands them to the platform", async () => {
    const { client, requests } = fakeServer();
    const { host, created } = fakeHost();
    const { result } = renderHook(() => useMinedSnapshot(client, ID_A, host));
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(result.current.state).toEqual({ status: "ready", url: `blob:snapshot:${ID_A}` });
    expect(created).toEqual([`blob:snapshot:${ID_A}`]);
    expect(requests.map((r) => r.path)).toEqual([`/mining/sentences/${ID_A}/snapshot`]);
  });

  it("gives the Snapshot back when it is no longer shown", async () => {
    const { client } = fakeServer();
    const { host, released } = fakeHost();
    const { result, unmount } = renderHook(() => useMinedSnapshot(client, ID_A, host));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(released).toEqual([]);
    unmount();
    expect(released).toEqual([`blob:snapshot:${ID_A}`]);
  });

  it("gives the old Snapshot back and reads the new one when the sentence changes", async () => {
    const { client } = fakeServer();
    const { host, released } = fakeHost();
    const { result, rerender } = renderHook(({ id }) => useMinedSnapshot(client, id, host), { initialProps: { id: ID_A } });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    rerender({ id: ID_B });
    expect(released).toEqual([`blob:snapshot:${ID_A}`]);
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state).toEqual({ status: "ready", url: `blob:snapshot:${ID_B}` }));
  });

  it("reads the Snapshot again when the sentence's version changes (a merge that replaced the picture)", async () => {
    const { client, requests } = fakeServer();
    const { host, released } = fakeHost();
    const { result, rerender } = renderHook(({ version }) => useMinedSnapshot(client, ID_A, host, version), {
      initialProps: { version: "2026-12-01T10:00:00Z" },
    });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    rerender({ version: "2026-12-02T10:00:00Z" });
    expect(released).toEqual([`blob:snapshot:${ID_A}`]);
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(requests).toHaveLength(2);
  });

  it("releases a Snapshot that arrives after the component has gone, and aborts the request", async () => {
    let release: (value: Response) => void = () => {};
    const { client, requests } = fakeServer({ snapshot: () => new Promise<Response>((resolve) => (release = resolve)) });
    const { host, created } = fakeHost();
    const { unmount } = renderHook(() => useMinedSnapshot(client, ID_A, host));
    await waitFor(() => expect(requests).toHaveLength(1));
    unmount();
    expect(requests[0]?.signal.aborted).toBe(true);
    release(new Response(bytesOf("late"), { headers: { "Content-Type": "image/webp" } }));
    await new Promise((r) => setTimeout(r, 10));
    expect(created).toEqual([]);
  });

  it("says the Snapshot could not be loaded, not that the server is unreachable, when the platform cannot make it", async () => {
    const { client } = fakeServer();
    const host: SnapshotHost = {
      create() {
        throw new Error("disk full");
      },
    };
    const { result } = renderHook(() => useMinedSnapshot(client, ID_A, host));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", message: "The Snapshot could not be loaded" });
  });

  it("surfaces a failed read with the server's message, and recovers on reload", async () => {
    let up = false;
    const { client } = fakeServer({
      snapshot: () => (up ? new Response(bytesOf("ok"), { headers: { "Content-Type": "image/webp" } }) : json(404, { code: "not_found", message: "no snapshot" })),
    });
    const { host } = fakeHost();
    const { result } = renderHook(() => useMinedSnapshot(client, ID_A, host));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", message: "no snapshot" });
    up = true;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
  });
});

/** A player that records what it was told and lets a test end the current clip. */
function fakePlayer() {
  let onEnded: (() => void) | null = null;
  const player = {
    loaded: [] as string[],
    events: [] as string[],
    disposed: 0,
    failLoad: false,
    async load(audio: ArrayBuffer) {
      if (player.failLoad) throw new Error("unsupported");
      player.loaded.push(labelOf(audio));
      player.events.push(`load:${labelOf(audio)}`);
    },
    async play() {
      player.events.push("play");
    },
    pause() {
      player.events.push("pause");
    },
    setRate() {},
    onEnded(cb: () => void) {
      onEnded = cb;
    },
    dispose() {
      player.disposed += 1;
    },
    finish() {
      onEnded?.();
    },
  };
  return player satisfies ReadAloudPlayer & Record<string, unknown>;
}

describe("useMinedVoiceClips", () => {
  it("fetches a clip on the first press, loads it into the player and plays it", async () => {
    const { client, requests } = fakeServer();
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    expect(requests).toEqual([]);
    act(() => result.current.toggle(ID_A));
    expect(result.current.state).toEqual({ status: "loading", id: ID_A });
    await waitFor(() => expect(result.current.state).toEqual({ status: "playing", id: ID_A }));
    expect(player.events).toEqual([`load:clip:${ID_A}`, "play"]);
    expect(requests.map((r) => r.path)).toEqual([`/mining/sentences/${ID_A}/voice-clip`]);
  });

  it("goes idle when the clip plays to its end, and plays it again from the cache", async () => {
    const { client, requests } = fakeServer();
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    act(() => player.finish());
    expect(result.current.state).toEqual({ status: "idle" });
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    expect(player.loaded).toEqual([`clip:${ID_A}`, `clip:${ID_A}`]);
    expect(requests).toHaveLength(1);
  });

  it("stops the clip when its own button is pressed again", async () => {
    const { client } = fakeServer();
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    act(() => result.current.toggle(ID_A));
    expect(result.current.state).toEqual({ status: "idle" });
    expect(player.events.at(-1)).toBe("pause");
    // The stopped clip's end, if the platform still reports it, changes nothing.
    act(() => player.finish());
    expect(result.current.state).toEqual({ status: "idle" });
  });

  it("stops a clip that is loading or playing from outside, and leaves an idle one and an error alone", async () => {
    const { client } = fakeServer({ voiceClip: (id) => (id === ID_B ? json(404, { code: "not_found", message: "no clip" }) : new Response(bytesOf("x"))) });
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.stop());
    expect(result.current.state).toEqual({ status: "idle" });

    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    act(() => result.current.stop());
    expect(result.current.state).toEqual({ status: "idle" });
    expect(player.events.at(-1)).toBe("pause");

    act(() => result.current.toggle(ID_B));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    act(() => result.current.stop());
    expect(result.current.state).toEqual({ status: "error", id: ID_B, message: "no clip" });
  });

  it("plays one clip at a time: another sentence's button replaces the one playing", async () => {
    const { client } = fakeServer();
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state).toEqual({ status: "playing", id: ID_A }));
    act(() => result.current.toggle(ID_B));
    await waitFor(() => expect(result.current.state).toEqual({ status: "playing", id: ID_B }));
    expect(player.loaded).toEqual([`clip:${ID_A}`, `clip:${ID_B}`]);
    // A's end arriving late (it was replaced) does not stop B.
    act(() => player.finish());
    expect(result.current.state).toEqual({ status: "idle" });
  });

  it("holds a failed fetch as a message for that sentence until the next press", async () => {
    let up = false;
    const { client } = fakeServer({
      voiceClip: () => (up ? new Response(bytesOf("ok"), { headers: { "Content-Type": "audio/ogg" } }) : json(404, { code: "not_found", message: "no clip" })),
    });
    const player = fakePlayer();
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", id: ID_A, message: "no clip" });
    up = true;
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
  });

  it("says the clip could not be played when the platform refuses it", async () => {
    const { client } = fakeServer();
    const player = fakePlayer();
    player.failLoad = true;
    const { result } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", id: ID_A, message: "The Voice Clip could not be played" });
  });

  it("stops and disposes the player when the Dictionary Entry goes away", async () => {
    const { client } = fakeServer();
    const player = fakePlayer();
    const { result, unmount } = renderHook(() => useMinedVoiceClips(client, () => player));
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    unmount();
    expect(player.disposed).toBe(1);
  });

  it("does not create a player until something is played", () => {
    const { client } = fakeServer();
    let created = 0;
    const { unmount } = renderHook(() =>
      useMinedVoiceClips(client, () => {
        created += 1;
        return fakePlayer();
      }),
    );
    unmount();
    expect(created).toBe(0);
  });
});

describe("useReadAloudExclusion", () => {
  function setup() {
    const { client } = fakeServer();
    const player = fakePlayer();
    const pauses: number[] = [];
    let busy = false;
    const view = renderHook(
      ({ readAloud }: { readAloud: ReadAloudAside | undefined }) => {
        const clips = useMinedVoiceClips(client, () => player);
        useReadAloudExclusion(clips, readAloud);
        return clips;
      },
      // `pause` is a new function on every render, as the reader's is.
      { initialProps: { readAloud: { busy, pause: () => pauses.push(1) } as ReadAloudAside | undefined } },
    );
    return {
      ...view,
      pauses,
      player,
      readAloud: (next: boolean) => {
        busy = next;
        view.rerender({ readAloud: { busy, pause: () => pauses.push(1) } });
      },
    };
  }

  it("pauses Read Aloud when a Voice Clip starts, once", async () => {
    const { result, pauses, rerender } = setup();
    expect(pauses).toEqual([]);
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    expect(pauses).toHaveLength(1);
    rerender({ readAloud: { busy: false, pause: () => pauses.push(1) } });
    expect(pauses).toHaveLength(1);
  });

  it("stops the Voice Clip when Read Aloud starts", async () => {
    const { result, readAloud, player } = setup();
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    readAloud(true);
    expect(result.current.state).toEqual({ status: "idle" });
    expect(player.events.at(-1)).toBe("pause");
  });

  it("does not pause Read Aloud again when it resumes while a clip was stopped by it", async () => {
    const { result, readAloud, pauses } = setup();
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
    expect(pauses).toHaveLength(1);
    readAloud(true);
    expect(pauses).toHaveLength(1);
  });

  it("does nothing without a Read Aloud", async () => {
    const { result, rerender } = setup();
    rerender({ readAloud: undefined });
    act(() => result.current.toggle(ID_A));
    await waitFor(() => expect(result.current.state.status).toBe("playing"));
  });
});
