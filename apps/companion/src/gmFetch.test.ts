import { describe, expect, it } from "vitest";
import { createGmFetch, ForeignOriginError, REQUEST_TIMEOUT_MS } from "./gmFetch.ts";
import { fakeGm, jsonAnswer } from "./test/fakeGm.ts";

const ORIGIN = "https://vjt.example.com:8443";

describe("createGmFetch", () => {
  it("sends the request through GM_xmlhttpRequest and hands back the answer as a Response", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(200, { total: 3 }));
    const gmFetch = createGmFetch(gm, ORIGIN);

    const response = await gmFetch(
      new Request(`${ORIGIN}/mining/sentences?entSeq=1358280&limit=1`, { headers: { Authorization: "Bearer t0ken" } }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({ total: 3 });
    expect(gm.requests).toHaveLength(1);
    expect(gm.requests[0]).toMatchObject({
      method: "GET",
      url: `${ORIGIN}/mining/sentences?entSeq=1358280&limit=1`,
      headers: { authorization: "Bearer t0ken" },
      responseType: "arraybuffer",
      timeout: REQUEST_TIMEOUT_MS,
    });
    expect(gm.requests[0]?.data).toBeUndefined();
  });

  it("carries a body for a write", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(200, {}));
    await createGmFetch(gm, ORIGIN)(
      new Request(`${ORIGIN}/x`, { method: "POST", body: JSON.stringify({ a: 1 }), headers: { "Content-Type": "application/json" } }),
    );
    expect(gm.requests[0]).toMatchObject({ method: "POST", data: '{"a":1}' });
  });

  it("refuses any address that is not the server's, without sending anything", async () => {
    const gm = fakeGm();
    const gmFetch = createGmFetch(gm, ORIGIN);
    for (const url of [
      "https://marumori.io/mining/sentences",
      "http://vjt.example.com:8443/mining/sentences",
      "https://vjt.example.com/mining/sentences",
      "https://evil.vjt.example.com:8443/mining/sentences",
    ]) {
      await expect(gmFetch(new Request(url, { headers: { Authorization: "Bearer t0ken" } })), url).rejects.toBeInstanceOf(
        ForeignOriginError,
      );
    }
    expect(gm.requests).toEqual([]);
  });

  it("gives an error status as a Response, as fetch does", async () => {
    const gm = fakeGm();
    gm.answer(jsonAnswer(401, { code: "unauthorized", message: "no" }));
    const response = await createGmFetch(gm, ORIGIN)(new Request(`${ORIGIN}/me`));
    expect(response.status).toBe(401);
    expect(response.ok).toBe(false);
  });

  it("gives a Response with no body for 304 and 204", async () => {
    const gm = fakeGm();
    gm.answer({ kind: "response", response: { status: 204, response: new ArrayBuffer(0) } });
    const response = await createGmFetch(gm, ORIGIN)(new Request(`${ORIGIN}/x`, { method: "DELETE" }));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
  });

  it("rejects the way fetch does when the server cannot be reached", async () => {
    for (const answer of [{ kind: "error" }, { kind: "timeout" }, { kind: "response", response: { status: 0 } }] as const) {
      const gm = fakeGm();
      gm.answer(answer);
      await expect(createGmFetch(gm, ORIGIN)(new Request(`${ORIGIN}/me`))).rejects.toBeInstanceOf(TypeError);
    }
  });

  it("keeps header lines it cannot read from stopping the answer", async () => {
    const gm = fakeGm();
    gm.answer({
      kind: "response",
      response: { status: 200, responseHeaders: "bad line\r\n: nothing\r\nbad name: x\r\nx-ok: yes\r\n", response: new ArrayBuffer(0) },
    });
    const response = await createGmFetch(gm, ORIGIN)(new Request(`${ORIGIN}/x`));
    expect(response.headers.get("x-ok")).toBe("yes");
  });
});
