import { act, renderHook, waitFor } from "@testing-library/react";
import { createApiClient, type MinedSentence, type MinedSource } from "@vjt/api-client";
import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { InterfaceLanguageProvider } from "../i18n/context.ts";
import { useMiningLibrary, type MiningLibraryState } from "./useMiningLibrary.ts";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const sentence = (n: number, over: Partial<MinedSentence> = {}): MinedSentence => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  text: `文${n}`,
  source: "",
  targets: [{ entSeq: 1000, spelling: "文" }],
  translation: `Sentence ${n}`,
  hasSnapshot: false,
  hasVoiceClip: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  ...over,
});

interface Call {
  method: string;
  path: string;
  search: string;
  body: string | null;
}

/** A Mining server: the listing (filtered and paged), the Sources, and what each test scripts for the rest. */
function fakeServer(
  count: number,
  scripted: (req: Request, url: URL, calls: Call[]) => Response | Promise<Response> | undefined = () => undefined,
) {
  const calls: Call[] = [];
  const all = Array.from({ length: count }, (_, i) => sentence(i + 1));
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const url = new URL(req.url);
      const body = req.method === "GET" || req.method === "DELETE" ? null : await req.clone().text();
      calls.push({ method: req.method, path: url.pathname, search: url.searchParams.toString(), body });
      const answer = scripted(req, url, calls);
      if (answer) return answer;
      if (req.method === "GET" && url.pathname === "/mining/sentences") {
        const entSeq = url.searchParams.get("entSeq");
        const source = url.searchParams.has("source") ? url.searchParams.get("source") : null;
        const items = all.filter(
          (s) =>
            (entSeq === null || s.targets.some((t) => String(t.entSeq) === entSeq)) &&
            (source === null || s.source === source),
        );
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const offset = Number(url.searchParams.get("offset") ?? "0");
        return json(200, { items: items.slice(offset, offset + limit), total: items.length, limit, offset });
      }
      const one = /^\/mining\/sentences\/([^/]+)$/.exec(url.pathname);
      if (req.method === "DELETE" && one) {
        const at = all.findIndex((s) => s.id === one[1]);
        if (at === -1) return json(404, { code: "not_found", message: "no such sentence" });
        all.splice(at, 1);
        return new Response(null, { status: 204 });
      }
      if (req.method === "GET" && url.pathname === "/mining/sources") {
        const sources: MinedSource[] = [{ source: "", count: count }];
        return json(200, sources);
      }
      return json(404, { code: "not_found", message: "not found" });
    },
  });
  return { client, calls, all };
}

const wrapper = (language: "en" | "ja" = "en") =>
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(InterfaceLanguageProvider, { language, setLanguage: () => undefined, children });
  };

const ready = (state: MiningLibraryState) => {
  if (state.status !== "ready") throw new Error(`state is ${state.status}`);
  return state.page;
};

const sentencesCalls = (calls: Call[]) => calls.filter((c) => c.path === "/mining/sentences" && c.method === "GET");

describe("useMiningLibrary: browsing", () => {
  it("lists the first page newest first, with its total, and the Sources with their counts", async () => {
    const { client, calls, all } = fakeServer(25);
    const { result } = renderHook(() => useMiningLibrary(client, {}, { pageSize: 10 }), { wrapper: wrapper() });
    expect(result.current.library.status).toBe("loading");
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    const page = ready(result.current.library);
    expect(page.items).toEqual(all.slice(0, 10));
    expect(page).toMatchObject({ total: 25, limit: 10, offset: 0 });
    expect(calls.find((c) => c.path === "/mining/sentences")?.search).toBe("limit=10&offset=0");
    await waitFor(() => expect(result.current.sources.status).toBe("ready"));
    expect(result.current.sources).toEqual({ status: "ready", sources: [{ source: "", count: 25 }] });
  });

  it("moves between pages with loadPage", async () => {
    const { client, all } = fakeServer(25);
    const { result } = renderHook(() => useMiningLibrary(client, {}, { pageSize: 10 }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    act(() => result.current.loadPage(10));
    await waitFor(() => expect(ready(result.current.library).offset).toBe(10));
    expect(ready(result.current.library).items).toEqual(all.slice(10, 20));
    act(() => result.current.loadPage(-5));
    await waitFor(() => expect(ready(result.current.library).offset).toBe(0));
  });

  it("filters by word and by Source, and sends an empty Source as present-and-empty", async () => {
    const { client, calls } = fakeServer(4);
    const { result, rerender } = renderHook(({ filter }) => useMiningLibrary(client, filter), {
      wrapper: wrapper(),
      initialProps: { filter: { entSeq: 1000 } as { entSeq?: number; source?: string } },
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    expect(sentencesCalls(calls).at(-1)?.search).toBe("entSeq=1000&limit=20&offset=0");

    rerender({ filter: { source: "" } });
    await waitFor(() => expect(sentencesCalls(calls)).toHaveLength(2));
    expect(sentencesCalls(calls).at(-1)?.search).toBe("source=&limit=20&offset=0");

    rerender({ filter: { entSeq: 7, source: "Game" } });
    await waitFor(() => expect(sentencesCalls(calls)).toHaveLength(3));
    expect(sentencesCalls(calls).at(-1)?.search).toBe("entSeq=7&source=Game&limit=20&offset=0");
  });

  it("starts again at the first page when the filter changes", async () => {
    const { client, calls } = fakeServer(30);
    const { result, rerender } = renderHook(({ filter }) => useMiningLibrary(client, filter, { pageSize: 10 }), {
      wrapper: wrapper(),
      initialProps: { filter: {} as { entSeq?: number } },
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    act(() => result.current.loadPage(20));
    await waitFor(() => expect(ready(result.current.library).offset).toBe(20));
    rerender({ filter: { entSeq: 1000 } });
    await waitFor(() => expect(ready(result.current.library).offset).toBe(0));
    expect(sentencesCalls(calls).at(-1)?.search).toBe("entSeq=1000&limit=10&offset=0");
  });

  it("holds a failed listing as an error and reads again on reload", async () => {
    let failing = true;
    const { client } = fakeServer(2, (req, url) =>
      failing && url.pathname === "/mining/sentences" && req.method === "GET"
        ? json(500, { code: "internal", message: "mining down" })
        : undefined,
    );
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("error"));
    expect(result.current.library).toEqual({ status: "error", message: "mining down" });
    failing = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
  });

  it("renders a failure in the Interface Language it is shown in", async () => {
    const { client } = fakeServer(0, (req, url) =>
      url.pathname === "/mining/sources" ? json(500, { code: "internal", message: "mining down" }) : undefined,
    );
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper("ja") });
    await waitFor(() => expect(result.current.sources.status).toBe("error"));
    expect(result.current.sources).toMatchObject({ status: "error", message: "サーバー側で問題が起きました" });
  });
});

describe("useMiningLibrary: actions", () => {
  it("edits only the fields given and patches the page in place", async () => {
    const server = fakeServer(3, (req, url) => {
      if (req.method !== "PATCH" || url.pathname !== `/mining/sentences/${server.all[1]!.id}`) return undefined;
      server.all[1]!.source = "Game";
      return json(200, server.all[1]);
    });
    const { client, calls, all } = server;
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.edit>> | undefined;
    await act(async () => {
      outcome = await result.current.edit(all[1]!.id, { source: "Game" });
    });
    expect(outcome).toMatchObject({ ok: true, sentence: { source: "Game" } });
    expect(calls.find((c) => c.method === "PATCH")?.body).toBe(JSON.stringify({ source: "Game" }));
    expect(ready(result.current.library).items[1]?.source).toBe("Game");
  });

  it("reports a duplicate with the sentence it would copy", async () => {
    const existing = sentence(9, { text: "同じ文" });
    const { client } = fakeServer(2, (req) =>
      req.method === "PATCH"
        ? json(409, { code: "duplicate_mined_sentence", message: "you already have this sentence", existing })
        : undefined,
    );
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.edit>> | undefined;
    await act(async () => {
      outcome = await result.current.edit(sentence(1).id, { text: "同じ文" });
    });
    expect(outcome).toEqual({
      ok: false,
      code: "duplicate_mined_sentence",
      message: "you already have this sentence",
      existing,
    });
  });

  it("answers an edit that empties the Target Words (204) by dropping the sentence", async () => {
    const server = fakeServer(3, (req) => {
      if (req.method !== "PATCH") return undefined;
      server.all.shift();
      return new Response(null, { status: 204 });
    });
    const { client, all } = server;
    const first = all[0]!;
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.edit>> | undefined;
    await act(async () => {
      outcome = await result.current.edit(first.id, { targets: [] });
    });
    expect(outcome).toEqual({ ok: true, sentence: null });
    expect(ready(result.current.library).items.map((s) => s.id)).not.toContain(first.id);
    expect(ready(result.current.library).total).toBe(2);
  });

  it("deletes a sentence, drops it from the page and reads the Sources again", async () => {
    const { client, calls, all } = fakeServer(3);
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.sources.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.remove(all[0]!.id)).toEqual({ ok: true });
    });
    expect(ready(result.current.library).items).toHaveLength(2);
    await waitFor(() => expect(calls.filter((c) => c.path === "/mining/sources")).toHaveLength(2));
  });

  it("keeps the sentence and says why when a delete fails", async () => {
    const { client } = fakeServer(2);
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.remove("00000000-0000-4000-8000-0000000000ff")).toEqual({
        ok: false,
        code: "not_found",
        message: "no such sentence",
      });
    });
    expect(ready(result.current.library).items).toHaveLength(2);
  });

  it("steps back a page when the last sentence of the last page is deleted", async () => {
    const { client, all } = fakeServer(11);
    const last = all[10]!;
    const { result } = renderHook(() => useMiningLibrary(client, {}, { pageSize: 10 }), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    act(() => result.current.loadPage(10));
    await waitFor(() => expect(ready(result.current.library).offset).toBe(10));
    await act(async () => {
      expect(await result.current.remove(last.id)).toEqual({ ok: true });
    });
    // The page it was on is now empty: the reread lands on the new last page.
    await waitFor(() => expect(ready(result.current.library)).toMatchObject({ offset: 0, total: 10 }));
    expect(ready(result.current.library).items).toHaveLength(10);
  });

  it("asks for a translation again and patches it in; says when no provider is assigned", async () => {
    let answer: "ok" | "none" = "none";
    const { client, all } = fakeServer(2, (req, url) => {
      if (req.method === "POST" && url.pathname.endsWith("/translation")) {
        return answer === "ok"
          ? json(200, { ...all[0], translation: "Fresh translation" })
          : json(409, { code: "translation_not_assigned", message: "no AI Provider is assigned to story" });
      }
      return undefined;
    });
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.retranslate(all[0]!.id)).toMatchObject({ ok: false, code: "translation_not_assigned" });
    });
    answer = "ok";
    await act(async () => {
      expect(await result.current.retranslate(all[0]!.id)).toMatchObject({ ok: true });
    });
    expect(ready(result.current.library).items[0]?.translation).toBe("Fresh translation");
  });

  it("reports an unreachable server for an action as a line, never a rejection", async () => {
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: async (req) => {
        if (new URL(req.url).pathname === "/mining/sentences" && req.method === "GET") {
          return json(200, { items: [], total: 0, limit: 20, offset: 0 });
        }
        if (new URL(req.url).pathname === "/mining/sources") return json(200, []);
        throw new TypeError("offline");
      },
    });
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.remove("x")).toEqual({ ok: false, message: "Cannot reach the server" });
    });
  });
});

describe("useMiningLibrary: saving by hand", () => {
  it("posts the sentence as multipart with the Target Words as JSON and returns the new sentence", async () => {
    const saved = sentence(50, { text: "新しい文", translation: "A new sentence" });
    let form: FormData | null = null;
    const { client } = fakeServer(1, (req) => {
      if (req.method === "POST" && new URL(req.url).pathname === "/mining/sentences") {
        return req.clone().formData().then((f) => {
          form = f;
          return json(201, saved);
        });
      }
      return undefined;
    });
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    const targets = [{ entSeq: 5, spelling: "新しい" }];
    let outcome: Awaited<ReturnType<typeof result.current.save>> | undefined;
    await act(async () => {
      outcome = await result.current.save({
        text: "新しい文",
        source: "Game",
        targets,
        snapshot: new Blob(["webp"], { type: "image/webp" }),
      });
    });
    expect(outcome).toEqual({ ok: true, sentence: saved, merged: false });
    const sent = form as unknown as FormData;
    expect(sent.get("text")).toBe("新しい文");
    expect(sent.get("source")).toBe("Game");
    expect(JSON.parse(String(sent.get("targets")))).toEqual(targets);
    expect(sent.get("merge")).toBe("false");
    expect(sent.get("replaceSnapshot")).toBe("false");
    expect((sent.get("snapshot") as Blob).size).toBe(4);
  });

  it("answers a duplicate with the existing sentence, and a merge with merged: true", async () => {
    const existing = sentence(7, { text: "同じ文" });
    const { client } = fakeServer(1, (req) => {
      if (req.method !== "POST" || new URL(req.url).pathname !== "/mining/sentences") return undefined;
      return req.clone().formData().then((f) =>
        f.get("merge") === "true"
          ? json(200, existing)
          : json(409, { code: "duplicate_mined_sentence", message: "you already have this sentence", existing }),
      );
    });
    const { result } = renderHook(() => useMiningLibrary(client), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    const input = { text: "同じ文", source: "", targets: [{ entSeq: 5, spelling: "同じ" }] };
    await act(async () => {
      expect(await result.current.save(input)).toMatchObject({ ok: false, code: "duplicate_mined_sentence", existing });
    });
    await act(async () => {
      expect(await result.current.save({ ...input, merge: true })).toEqual({ ok: true, sentence: existing, merged: true });
    });
  });
});

describe("useMiningLibrary: the translation that is still coming", () => {
  /** A server where a save puts the sentence first in the listing, and its translation arrives on the `arrivesOn`th read. */
  function savingServer(arrivesOn: number) {
    const waiting = sentence(60, { text: "訳待ち", translation: null });
    let reads = 0;
    const server = fakeServer(1, (req, url) => {
      if (req.method === "POST" && url.pathname === "/mining/sentences") {
        server.all.unshift(waiting);
        return json(201, waiting);
      }
      if (req.method === "GET" && url.pathname === `/mining/sentences/${waiting.id}`) {
        reads += 1;
        if (reads >= arrivesOn) waiting.translation = "Waiting for a translation";
        return json(200, waiting);
      }
      return undefined;
    });
    return { ...server, reads: () => reads, waiting };
  }
  const input = { text: "訳待ち", source: "", targets: [{ entSeq: 5, spelling: "訳" }] };

  it("reads a saved sentence again after a short wait and shows the translation once it is there", async () => {
    const { client, reads } = savingServer(2);
    const { result } = renderHook(() => useMiningLibrary(client, {}, { translationDelaysMs: [5, 5] }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      await result.current.save(input);
    });
    await waitFor(() => expect(ready(result.current.library).items[0]?.text).toBe("訳待ち"));
    expect(ready(result.current.library).items[0]?.translation).toBeNull();
    await waitFor(() => expect(ready(result.current.library).items[0]?.translation).toBe("Waiting for a translation"));
    expect(reads()).toBe(2);
  });

  it("stops after the last delay", async () => {
    const { client, reads } = savingServer(99);
    const { result } = renderHook(() => useMiningLibrary(client, {}, { translationDelaysMs: [3, 3] }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      await result.current.save(input);
    });
    await waitFor(() => expect(reads()).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(reads()).toBe(2);
  });

  it("does not read again when the translation is already there", async () => {
    const { client, reads, waiting } = savingServer(99);
    waiting.translation = "Already here";
    const { result } = renderHook(() => useMiningLibrary(client, {}, { translationDelaysMs: [3, 3] }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      await result.current.save(input);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reads()).toBe(0);
  });

  it("does not read again after it has unmounted with a read still in flight", async () => {
    const waiting = sentence(60, { text: "訳待ち", translation: null });
    let reads = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client } = fakeServer(1, (req, url) => {
      if (req.method === "POST" && url.pathname === "/mining/sentences") return json(201, waiting);
      if (req.method === "GET" && url.pathname === `/mining/sentences/${waiting.id}`) {
        reads += 1;
        return gate.then(() => json(200, waiting));
      }
      return undefined;
    });
    const { result, unmount } = renderHook(() => useMiningLibrary(client, {}, { translationDelaysMs: [3, 3] }), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.library.status).toBe("ready"));
    await act(async () => {
      await result.current.save(input);
    });
    await waitFor(() => expect(reads).toBe(1));
    unmount();
    release();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(reads).toBe(1);
  });
});
