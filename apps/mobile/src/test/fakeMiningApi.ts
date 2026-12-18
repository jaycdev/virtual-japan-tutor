// A fake of the Mining operations the Dictionary Entry reads (issue #151):
// the listing for one word, and the Snapshot and Voice Clip routes. Tests drive
// the real hooks and the real client; only the server is fake. A media route's
// bytes are `snapshot:<id>` / `voice-clip:<id>`, so a test can tell what the
// app was given.
import { createApiClient, type ApiClient, type MinedSentence } from "@vjt/api-client";

export interface FakeMiningApi {
  client: ApiClient;
  /** Every request, in order. */
  requests: { method: string; path: string; search: string }[];
  /** The Learner's Mined Sentences, newest first; tests may change them between requests. */
  sentences: MinedSentence[];
  /** Answer the next requests whose path matches with this response (once each), then fall back to the fake. */
  failNext(pathEnd: string, response: Response): void;
}

export function mined(n: number, over: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    text: `毎日学校に行く${n}。`,
    source: "",
    targets: [{ entSeq: 990101, spelling: "学校" }],
    translation: `I go to school every day ${n}.`,
    hasSnapshot: false,
    hasVoiceClip: false,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

export function fakeMiningApi(sentences: MinedSentence[] = []): FakeMiningApi {
  const requests: FakeMiningApi["requests"] = [];
  const failures: { pathEnd: string; response: Response }[] = [];
  const api: FakeMiningApi = {
    client: null as unknown as ApiClient,
    requests,
    sentences,
    failNext: (pathEnd, response) => {
      failures.push({ pathEnd, response });
    },
  };
  const json = (body: unknown, status = 200) => Response.json(body, { status });

  api.client = createApiClient({
    baseUrl: "http://127.0.0.1:8787",
    fetch: async (req) => {
      const url = new URL(req.url);
      requests.push({ method: req.method, path: url.pathname, search: url.searchParams.toString() });
      const failure = failures.findIndex((f) => url.pathname.endsWith(f.pathEnd));
      if (failure !== -1) return failures.splice(failure, 1)[0]!.response;

      if (req.method === "GET" && url.pathname === "/mining/sentences") {
        const entSeq = url.searchParams.get("entSeq");
        const items = api.sentences.filter((m) => entSeq === null || m.targets.some((t) => String(t.entSeq) === entSeq));
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const offset = Number(url.searchParams.get("offset") ?? "0");
        return json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
      }
      const media = /^\/mining\/sentences\/([^/]+)\/(snapshot|voice-clip)$/.exec(url.pathname);
      if (req.method === "GET" && media) {
        const [, id, kind] = media;
        const sentence = api.sentences.find((m) => m.id === id);
        const has = kind === "snapshot" ? sentence?.hasSnapshot : sentence?.hasVoiceClip;
        if (!has) return json({ code: "not_found", message: "not found" }, 404);
        return new Response(new TextEncoder().encode(`${kind}:${id}`), {
          status: 200,
          headers: { "Content-Type": kind === "snapshot" ? "image/webp" : "audio/ogg", "Cache-Control": "private" },
        });
      }
      return json({ code: "not_found", message: "not found" }, 404);
    },
  });
  return api;
}
