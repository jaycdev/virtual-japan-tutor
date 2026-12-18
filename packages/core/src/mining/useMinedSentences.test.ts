import { act, renderHook, waitFor } from "@testing-library/react";
import { createApiClient, type MinedSentence } from "@vjt/api-client";
import { createElement, useLayoutEffect, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { InterfaceLanguageProvider } from "../i18n/context.ts";
import { MINED_SENTENCES_PREVIEW, MINED_SENTENCES_STEP, useMinedSentences } from "./useMinedSentences.ts";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const sentence = (n: number, over: Partial<MinedSentence> = {}): MinedSentence => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  text: `文${n}`,
  source: "",
  targets: [{ entSeq: 1000, spelling: "文" }],
  translation: null,
  hasSnapshot: false,
  hasVoiceClip: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  ...over,
});

/** `count` Mined Sentences for the word, newest first (so sentence 1 is the newest), paged like the server. */
function fakeServer(count: number, opts: { failFrom?: number } = {}) {
  const calls: string[] = [];
  const all = Array.from({ length: count }, (_, i) => sentence(i + 1));
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const url = new URL(req.url);
      calls.push(`${url.pathname}?${url.searchParams.toString()}`);
      if (url.pathname !== "/mining/sentences") return json(404, { code: "not_found", message: "not found" });
      const limit = Number(url.searchParams.get("limit") ?? "50");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      if (opts.failFrom !== undefined && offset >= opts.failFrom) return json(500, { code: "internal", message: "mining down" });
      return json(200, { items: all.slice(offset, offset + limit), total: all.length, limit, offset });
    },
  });
  return { client, calls, all };
}

const ready = (state: ReturnType<typeof useMinedSentences>["state"]) => {
  if (state.status !== "ready") throw new Error(`state is ${state.status}`);
  return state;
};

describe("useMinedSentences", () => {
  it("asks for the word's Mined Sentences by entSeq and shows the first few, newest first", async () => {
    const { client, calls, all } = fakeServer(8);
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    const state = ready(result.current.state);
    expect(state.sentences).toEqual(all.slice(0, MINED_SENTENCES_PREVIEW));
    expect(state.total).toBe(8);
    expect(state.remaining).toBe(8 - MINED_SENTENCES_PREVIEW);
    expect(calls).toEqual(["/mining/sentences?entSeq=1000&limit=50"]);
  });

  it("filters by Source as well, and sends an empty Source as present-and-empty", async () => {
    const { client, calls } = fakeServer(2);
    const { result, rerender } = renderHook(({ filter }) => useMinedSentences(client, filter), {
      initialProps: { filter: { source: "Game" } as { entSeq?: number; source?: string } },
    });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(calls[0]).toBe("/mining/sentences?source=Game&limit=50");
    rerender({ filter: { entSeq: 1000, source: "" } });
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toBe("/mining/sentences?entSeq=1000&source=&limit=50");
  });

  it("lists every sentence when no word is given", async () => {
    const { client, calls } = fakeServer(2);
    const { result } = renderHook(() => useMinedSentences(client, {}));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(calls).toEqual(["/mining/sentences?limit=50"]);
  });

  it("reads ready with nothing to show for a word that has no Mined Sentences", async () => {
    const { client } = fakeServer(0);
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(ready(result.current.state)).toMatchObject({ sentences: [], total: 0, remaining: 0 });
  });

  it("reveals more from what it already holds, without another request", async () => {
    const { client, calls } = fakeServer(12);
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    act(() => result.current.showMore());
    expect(ready(result.current.state).sentences).toHaveLength(MINED_SENTENCES_PREVIEW + MINED_SENTENCES_STEP);
    act(() => result.current.showMore());
    const state = ready(result.current.state);
    expect(state.sentences).toHaveLength(12);
    expect(state.remaining).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("reveals more even when pressed as soon as the first page has committed", async () => {
    const { client } = fakeServer(12);
    // Press from a layout effect: that is after the page's commit and before any passive effect has run.
    const { result } = renderHook(() => {
      const read = useMinedSentences(client, 1000);
      useLayoutEffect(() => {
        if (read.state.status === "ready" && read.state.sentences.length === MINED_SENTENCES_PREVIEW) read.showMore();
      });
      return read;
    });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    await waitFor(() =>
      expect(ready(result.current.state).sentences).toHaveLength(MINED_SENTENCES_PREVIEW + MINED_SENTENCES_STEP),
    );
  });

  it("asks for the next page when the loaded ones run out, and keeps each sentence once", async () => {
    const { client, calls, all } = fakeServer(60);
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    // Reveal everything the first page holds (3 + 5 * 10 = 53 > 50 asks for the rest).
    for (let i = 0; i < 9; i++) act(() => result.current.showMore());
    expect(calls).toHaveLength(1);
    act(() => result.current.showMore());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toBe("/mining/sentences?entSeq=1000&limit=50&offset=50");
    await waitFor(() => expect(ready(result.current.state).loadingMore).toBe(false));
    const state = ready(result.current.state);
    expect(state.sentences.map((s) => s.id)).toEqual(all.slice(0, 53).map((s) => s.id));
    expect(state.remaining).toBe(7);
  });

  it("holds a failed next page as a message and tries that page again on the next press", async () => {
    const { client, calls } = fakeServer(60, { failFrom: 50 });
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    for (let i = 0; i < 10; i++) act(() => result.current.showMore());
    await waitFor(() => expect(ready(result.current.state).moreError).toBe("mining down"));
    // The first page is still there.
    expect(ready(result.current.state).sentences.length).toBeGreaterThanOrEqual(50);
    act(() => result.current.showMore());
    await waitFor(() => expect(calls.filter((c) => c.includes("offset=50"))).toHaveLength(2));
  });

  it("surfaces a failed read with the server's message, and recovers on reload", async () => {
    let up = false;
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: async () =>
        up
          ? json(200, { items: [sentence(1)], total: 1, limit: 50, offset: 0 })
          : json(500, { code: "internal", message: "mining down" }),
    });
    const { result } = renderHook(() => useMinedSentences(client, 1000));
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", message: "mining down" });
    up = true;
    act(() => result.current.reload());
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(ready(result.current.state).sentences).toHaveLength(1);
  });

  it("reports an unreachable server in the Interface Language", async () => {
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: async () => {
        throw new TypeError("offline");
      },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(InterfaceLanguageProvider, { language: "ja", setLanguage: () => undefined }, children);
    const { result } = renderHook(() => useMinedSentences(client, 1000), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", message: "サーバーに接続できません" });
  });

  it("drops a stale answer when the word changes mid-flight", async () => {
    const releases = new Map<string, (value: Response) => void>();
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: (req) =>
        new Promise<Response>((resolve) => {
          releases.set(new URL(req.url).searchParams.get("entSeq") ?? "", resolve);
        }),
    });
    const { result, rerender } = renderHook(({ ent }) => useMinedSentences(client, ent), { initialProps: { ent: 1 } });
    rerender({ ent: 2 });
    await waitFor(() => expect(releases.size).toBe(2));
    act(() => releases.get("2")?.(json(200, { items: [sentence(2)], total: 1, limit: 50, offset: 0 })));
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    act(() => releases.get("1")?.(json(200, { items: [sentence(1)], total: 1, limit: 50, offset: 0 })));
    await new Promise((r) => setTimeout(r, 10));
    expect(ready(result.current.state).sentences.map((s) => s.text)).toEqual(["文2"]);
  });
});
