import { describe, expect, it } from "vitest";
import { GmUnavailableError, gmFrom } from "./gm.ts";
import { createServerCall, ForeignOriginError, REQUEST_TIMEOUT_MS, UnreachableError } from "./gmRequest.ts";
import { fakeGm, jsonAnswer } from "./test/fakeGm.ts";

const ORIGIN = "https://vjt.example.com:8443";
const get = (url: string, headers: Record<string, string> = {}) => ({ method: "GET" as const, url, headers });
const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);

describe("createServerCall", () => {
  it("sends the request through GM_xmlhttpRequest with a plain headers object and hands back the answer", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(200, { total: 3 }));
    const call = createServerCall(gm, ORIGIN);

    const answer = await call(get(`${ORIGIN}/mining/sentences?entSeq=1358280`, { Authorization: "Bearer t0ken" }));

    expect(answer.status).toBe(200);
    expect(answer.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(text(answer.bytes))).toEqual({ total: 3 });
    expect(gm.requests).toHaveLength(1);
    expect(gm.requests[0]).toMatchObject({
      method: "GET",
      url: `${ORIGIN}/mining/sentences?entSeq=1358280`,
      headers: { Authorization: "Bearer t0ken" },
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT_MS,
    });
    expect(Object.getPrototypeOf(gm.requests[0]?.headers)).toBe(Object.prototype);
  });

  it("refuses any address that is not the server's, without sending anything", async () => {
    const gm = fakeGm();
    const call = createServerCall(gm, ORIGIN);
    for (const url of [
      "https://marumori.io/mining/sentences",
      "http://vjt.example.com:8443/mining/sentences",
      "https://vjt.example.com/mining/sentences",
      "https://evil.vjt.example.com:8443/mining/sentences",
      "not a url",
    ]) {
      await expect(call(get(url, { Authorization: "Bearer t0ken" })), url).rejects.toBeInstanceOf(ForeignOriginError);
    }
    expect(gm.requests).toEqual([]);
  });

  it("compares origins the way a browser writes them: the default port is the same origin", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(200, {}));
    await createServerCall(gm, "https://vjt.example.com:443")(get("https://vjt.example.com/mining/sentences"));
    expect(gm.requests).toHaveLength(1);
    await createServerCall(gm, "https://vjt.example.com")(get("https://vjt.example.com:443/x"));
    expect(gm.requests).toHaveLength(2);
  });

  it("gives an error status as an answer, and a delete's empty body as empty bytes", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(401, { code: "unauthorized" }), { kind: "response", response: { status: 204, response: null } });
    const call = createServerCall(gm, ORIGIN);
    expect((await call(get(`${ORIGIN}/me`))).status).toBe(401);
    const deleted = await call({ method: "DELETE", url: `${ORIGIN}/x`, headers: {} });
    expect(deleted.status).toBe(204);
    expect(deleted.bytes.byteLength).toBe(0);
  });

  it("rejects as unreachable when there is no answer", async () => {
    for (const answer of [{ kind: "error" }, { kind: "timeout" }, { kind: "response", response: { status: 0 } }] as const) {
      const gm = fakeGm();
      gm.answer(answer);
      await expect(createServerCall(gm, ORIGIN)(get(`${ORIGIN}/me`))).rejects.toBeInstanceOf(UnreachableError);
    }
  });

  it("keeps header lines it cannot read from stopping the answer", async () => {
    const gm = fakeGm();
    gm.answer({
      kind: "response",
      response: { status: 200, responseHeaders: "bad line\r\n: nothing\r\nX-Ok: yes\r\n", response: new ArrayBuffer(0) },
    });
    expect((await createServerCall(gm, ORIGIN)(get(`${ORIGIN}/x`))).headers).toEqual({ "x-ok": "yes" });
  });

  it("rejects with GmUnavailableError when the manager did not provide GM_xmlhttpRequest", async () => {
    const call = createServerCall(gmFrom({}), ORIGIN);
    await expect(call(get(`${ORIGIN}/x`))).rejects.toBeInstanceOf(GmUnavailableError);
  });
});
