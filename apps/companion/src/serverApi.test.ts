import { describe, expect, it } from "vitest";
import { createServerApi } from "./serverApi.ts";
import { createTokenStore } from "./tokenStore.ts";
import { fakeGm, jsonAnswer } from "./test/fakeGm.ts";

const ORIGIN = "https://vjt.example.com";
const TOKEN = "device-token-value-1234567890";

function setup(token: string | null = TOKEN) {
  const gm = fakeGm(token === null ? {} : { deviceToken: token });
  const api = createServerApi({ gm, tokens: createTokenStore(gm), serverOrigin: ORIGIN });
  return { gm, api };
}

const page = (total: number) => ({ items: [], total, limit: 1, offset: 0 });

describe("countMinedSentences", () => {
  it("asks for one sentence of the entry and reports how many there are in all", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(200, page(3)));

    expect(await api.countMinedSentences(1358280)).toEqual({ status: "ok", total: 3 });
    expect(gm.requests).toHaveLength(1);
    const sent = gm.requests[0];
    expect(sent?.method).toBe("GET");
    expect(new URL(sent?.url ?? "").pathname).toBe("/mining/sentences");
    expect(new URL(sent?.url ?? "").searchParams.get("entSeq")).toBe("1358280");
    expect(new URL(sent?.url ?? "").searchParams.get("limit")).toBe("1");
    expect(sent?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("reports none as none", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(200, page(0)));
    expect(await api.countMinedSentences(7)).toEqual({ status: "ok", total: 0 });
  });

  it("sends nothing when no Device Token has been set", async () => {
    const { gm, api } = setup(null);
    expect(await api.countMinedSentences(7)).toEqual({ status: "no-token" });
    expect(gm.requests).toEqual([]);
  });

  it("says the token was refused for a 401 and a 403", async () => {
    for (const status of [401, 403]) {
      const { gm, api } = setup();
      gm.answer(jsonAnswer(status, { code: "unauthorized", message: "no" }));
      expect(await api.countMinedSentences(7), String(status)).toEqual({ status: "refused" });
    }
  });

  it("says the server is unreachable when the call fails, and failed on any other answer", async () => {
    const down = setup();
    down.gm.answer({ kind: "error" });
    expect(await down.api.countMinedSentences(7)).toEqual({ status: "unreachable" });

    const broken = setup();
    broken.gm.answer(jsonAnswer(500, { code: "internal", message: "boom" }));
    expect(await broken.api.countMinedSentences(7)).toEqual({ status: "failed" });
  });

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
      for (const answer of [jsonAnswer(200, page(1)), jsonAnswer(401, {}), { kind: "error" } as const]) {
        gm.answer(answer);
        outcomes.push(await api.countMinedSentences(7));
      }
      expect(JSON.stringify([outcomes, logged])).not.toContain(TOKEN);
    } finally {
      spies.forEach((restore) => restore());
    }
  });

  it("sends the token only to the server it was written for", async () => {
    const { gm, api } = setup();
    gm.answer(jsonAnswer(200, page(1)));
    await api.countMinedSentences(7);
    expect(gm.requests.every((r) => new URL(r.url).origin === ORIGIN)).toBe(true);
  });
});
