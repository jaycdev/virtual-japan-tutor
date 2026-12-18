import { describe, expect, it } from "vitest";
import { GmUnavailableError } from "./gm.ts";
import { createServerApi } from "./serverApi.ts";
import { createTokenStore } from "./tokenStore.ts";
import { fakeGm, jsonAnswer, type FakeAnswer } from "./test/fakeGm.ts";
import { minedSentence, sentencePage } from "./test/sentences.ts";

const ORIGIN = "https://vjt.example.com";
const TOKEN = "device-token-value-1234567890";

function setup(token: string | null = TOKEN) {
  const gm = fakeGm(token === null ? {} : { deviceToken: token });
  const api = createServerApi({ gm, tokens: createTokenStore(gm), serverOrigin: ORIGIN });
  return { gm, api };
}

const bytesAnswer = (status: number, bytes: number[], type: string): FakeAnswer => ({
  kind: "response",
  response: {
    status,
    responseHeaders: `content-type: ${type}\r\n`,
    response: new Uint8Array(bytes).buffer as ArrayBuffer,
  },
});

describe("listMinedSentences", () => {
  it("asks for the entry's sentences, as many as the server gives at once, with the token", async () => {
    const { gm, api } = setup();
    const one = minedSentence();
    gm.answer(jsonAnswer(200, sentencePage([one], 1)));

    expect(await api.listMinedSentences(1358280)).toEqual({ status: "ok", sentences: [one], total: 1 });
    const sent = gm.requests[0];
    expect(sent?.method).toBe("GET");
    const url = new URL(sent?.url ?? "");
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe("/mining/sentences");
    expect(url.searchParams.get("entSeq")).toBe("1358280");
    expect(url.searchParams.get("limit")).toBe("200");
    expect(sent?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("sends nothing when no Device Token has been set", async () => {
    const { gm, api } = setup(null);
    expect(await api.listMinedSentences(7)).toEqual({ status: "no-token" });
    expect(gm.requests).toEqual([]);
  });

  it("says the token was refused for a 401 and a 403", async () => {
    for (const status of [401, 403]) {
      const { gm, api } = setup();
      gm.answer(jsonAnswer(status, { code: "unauthorized", message: "no" }));
      expect(await api.listMinedSentences(7), String(status)).toEqual({ status: "refused" });
    }
  });

  it("says the server is unreachable when the call fails, and failed on any other answer", async () => {
    const down = setup();
    down.gm.answer({ kind: "error" });
    expect(await down.api.listMinedSentences(7)).toEqual({ status: "unreachable" });

    const broken = setup();
    broken.gm.answer(jsonAnswer(500, { code: "internal", message: "boom" }));
    expect(await broken.api.listMinedSentences(7)).toEqual({ status: "failed" });
  });
});

describe("later pages", () => {
  it("asks for the next page from where the loaded ones end, and not for an offset on the first", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(200, sentencePage([minedSentence()], 201)));
    expect(await api.listMinedSentences(7)).toMatchObject({ status: "ok", total: 201 });
    expect(new URL(gm.requests[0]?.url ?? "").searchParams.has("offset")).toBe(false);
    expect(await api.listMinedSentences(7, 200)).toMatchObject({ status: "ok", total: 201 });
    expect(new URL(gm.requests[1]?.url ?? "").searchParams.get("offset")).toBe("200");
  });
});

describe("what is not a page of sentences", () => {
  it("is a failure, not a crash", async () => {
    for (const body of [{ items: [{ id: 1 }], total: 1 }, { items: [], total: "1" }, "nope", null]) {
      const { gm, api } = setup();
      gm.answer(jsonAnswer(200, body));
      expect(await api.listMinedSentences(7), JSON.stringify(body)).toEqual({ status: "failed" });
    }
    const { gm, api } = setup();
    gm.answer({ kind: "response", response: { status: 200, response: new TextEncoder().encode("<html>").buffer as ArrayBuffer } });
    expect(await api.listMinedSentences(7)).toEqual({ status: "failed" });
  });
});

describe("a userscript manager that did not grant what the Companion needs", () => {
  it("is told apart from a server that cannot be reached", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.xmlHttpRequest = () => {
      throw new GmUnavailableError("GM_xmlhttpRequest");
    };
    const api = createServerApi({ gm, tokens: createTokenStore(gm), serverOrigin: ORIGIN });
    expect(await api.listMinedSentences(7)).toEqual({ status: "no-grant" });
    expect(await api.snapshot("a")).toEqual({ status: "no-grant" });

    const noStorage = fakeGm();
    noStorage.getValue = async () => Promise.reject(new GmUnavailableError("GM_getValue"));
    const lonely = createServerApi({ gm: noStorage, tokens: createTokenStore(noStorage), serverOrigin: ORIGIN });
    expect(await lonely.deleteMinedSentence("a")).toEqual({ status: "no-grant" });
  });
});

describe("the media", () => {
  it("reads a Snapshot and a Voice Clip as bytes, from their own routes", async () => {
    const { gm, api } = setup();
    gm.answer(bytesAnswer(200, [1, 2, 3], "image/webp"), bytesAnswer(200, [9, 8], "audio/ogg"));

    const snapshot = await api.snapshot("abc");
    const clip = await api.voiceClip("abc");
    expect(snapshot.status === "ok" && [...new Uint8Array(snapshot.bytes)]).toEqual([1, 2, 3]);
    expect(clip.status === "ok" && [...new Uint8Array(clip.bytes)]).toEqual([9, 8]);
    expect(gm.requests.map((r) => new URL(r.url).pathname)).toEqual([
      "/mining/sentences/abc/snapshot",
      "/mining/sentences/abc/voice-clip",
    ]);
    expect(gm.requests.every((r) => r.headers?.Authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it("reports the trouble when the media cannot be had", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(404, { code: "not_found", message: "none" }), jsonAnswer(401, {}), { kind: "error" });
    expect(await api.snapshot("abc")).toEqual({ status: "failed" });
    expect(await api.voiceClip("abc")).toEqual({ status: "refused" });
    expect(await api.snapshot("abc")).toEqual({ status: "unreachable" });
    expect(await setup(null).api.voiceClip("abc")).toEqual({ status: "no-token" });
  });
});

describe("deleteMinedSentence", () => {
  it("deletes the sentence and says so on a 204", async () => {
    const { gm, api } = setup();
    gm.answer({ kind: "response", response: { status: 204, response: null } });
    expect(await api.deleteMinedSentence("abc")).toEqual({ status: "ok" });
    expect(gm.requests[0]?.method).toBe("DELETE");
    expect(new URL(gm.requests[0]?.url ?? "").pathname).toBe("/mining/sentences/abc");
    expect(gm.requests[0]?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("reports refused, failed and unreachable", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(403, { code: "forbidden", message: "scope" }), jsonAnswer(404, {}), { kind: "timeout" });
    expect(await api.deleteMinedSentence("abc")).toEqual({ status: "refused" });
    expect(await api.deleteMinedSentence("abc")).toEqual({ status: "failed" });
    expect(await api.deleteMinedSentence("abc")).toEqual({ status: "unreachable" });
    expect(await setup(null).api.deleteMinedSentence("abc")).toEqual({ status: "no-token" });
  });
});

describe("the token", () => {
  it("never lets the token into anything it returns or logs", async () => {
    const logged: unknown[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => {
      const original = console[name];
      console[name] = (...args: unknown[]) => void logged.push(args);
      return () => (console[name] = original);
    });
    try {
      const { gm, api } = setup();
      const outcomes = [] as unknown[];
      for (const answer of [jsonAnswer(200, sentencePage([minedSentence()])), jsonAnswer(401, {}), { kind: "error" } as const]) {
        gm.answer(answer);
        outcomes.push(await api.listMinedSentences(7));
      }
      expect(JSON.stringify([outcomes, logged])).not.toContain(TOKEN);
    } finally {
      spies.forEach((restore) => restore());
    }
  });

  it("sends the token only to the server it was written for", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(200, sentencePage([])));
    await api.listMinedSentences(7);
    expect(gm.requests.every((r) => new URL(r.url).origin === ORIGIN)).toBe(true);
  });
});
