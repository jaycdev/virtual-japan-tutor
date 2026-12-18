// @vitest-environment node
// Node's own FormData, Blob and Request: the multipart body is built and read by the same
// implementation, as it is in the webview.

import { describe, expect, it } from "vitest";

import { fakeInvoke, jsonReply, packResponse } from "../test/fakeRust.ts";
import { createScannerApi } from "./scannerApi.ts";
import { createTauriFetch, TransportError, unpackResponse } from "./tauriFetch.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

function bodyText(args: unknown): string {
  return Buffer.from(args as Uint8Array).toString("latin1");
}

describe("the fetch that goes through Rust", () => {
  it("sends only the method, the path and the content headers, never the host", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, []));
    const fetchViaRust = createTauriFetch(invoke);
    await fetchViaRust(
      new Request("http://scanner.invalid/mining/sources?limit=5", { headers: { accept: "application/json" } }),
    );
    expect(invoke.calls).toHaveLength(1);
    const call = invoke.calls[0]!;
    expect(call.command).toBe("api_request");
    expect(call.headers).toEqual({
      "x-vjt-method": "GET",
      "x-vjt-path": "/mining/sources?limit=5",
      "x-vjt-accept": "application/json",
    });
    expect(Object.values(call.headers).join(" ")).not.toContain("scanner.invalid");
  });

  it("never puts an Authorization header or the saved token on the call", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, []));
    await createTauriFetch(invoke)(
      new Request("http://scanner.invalid/mining/sources", { headers: { authorization: "Bearer secret" } }),
    );
    expect(Object.keys(invoke.calls[0]!.headers)).not.toContain("authorization");
    expect(JSON.stringify(invoke.calls[0]!.headers)).not.toContain("secret");
  });

  it("passes an address and token typed in the settings window as an override", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, []));
    await createTauriFetch(invoke, { baseUrl: "http://10.0.0.5:8080", token: "typed-token" })(
      new Request("http://scanner.invalid/mining/sources"),
    );
    expect(invoke.calls[0]!.headers["x-vjt-base-url"]).toBe("http://10.0.0.5:8080");
    expect(invoke.calls[0]!.headers["x-vjt-token"]).toBe("typed-token");
  });

  it("returns the status, the content type and the body Rust sends back", async () => {
    const invoke = fakeInvoke(() => jsonReply(409, { code: "ocr_not_assigned", message: "no provider" }));
    const response = await createTauriFetch(invoke)(new Request("http://scanner.invalid/mining/ocr", { method: "POST" }));
    expect(response.status).toBe(409);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({ code: "ocr_not_assigned", message: "no provider" });
  });

  it("builds a bodiless response for a 204", () => {
    const response = unpackResponse(packResponse(204, "", null));
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it("turns Rust's errors into a TransportError", async () => {
    const reject = (payload: unknown) =>
      createTauriFetch(
        fakeInvoke(() => {
          throw payload;
        }),
      )(new Request("http://scanner.invalid/mining/sources"));
    await expect(reject({ kind: "notConfigured" })).rejects.toMatchObject({ failure: "notConfigured" });
    await expect(reject({ kind: "noToken" })).rejects.toMatchObject({ failure: "noToken" });
    await expect(reject({ kind: "network", message: "timed out" })).rejects.toMatchObject({
      failure: "network",
      message: "timed out",
    });
    await expect(reject("something odd")).rejects.toBeInstanceOf(TransportError);
  });
});

describe("reading the text off the box", () => {
  it("posts the PNG as a multipart `image` to /mining/ocr and returns the text", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, { text: "  お前はもう死んでいる  " }));
    const outcome = await createScannerApi(invoke).readText(PNG);
    expect(outcome).toEqual({ kind: "text", text: "お前はもう死んでいる" });

    const call = invoke.calls[0]!;
    expect(call.headers["x-vjt-method"]).toBe("POST");
    expect(call.headers["x-vjt-path"]).toBe("/mining/ocr");
    expect(call.headers["x-vjt-content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    const text = bodyText(call.args);
    expect(text).toContain('name="image"');
    expect(text).toContain('filename="box.png"');
    expect(text).toContain("Content-Type: image/png");
    expect(text).toContain("\x89PNG");
  });

  it("treats no text, or only spaces, as the empty answer", async () => {
    for (const text of ["", "   \n"]) {
      const invoke = fakeInvoke(() => jsonReply(200, { text }));
      expect(await createScannerApi(invoke).readText(PNG)).toEqual({ kind: "empty" });
    }
  });

  it("says when no OCR provider is assigned", async () => {
    const invoke = fakeInvoke(() => jsonReply(409, { code: "ocr_not_assigned", message: "No provider" }));
    expect(await createScannerApi(invoke).readText(PNG)).toEqual({ kind: "notAssigned" });
  });

  it("returns the provider's failure with its code and message", async () => {
    const invoke = fakeInvoke(() => jsonReply(502, { code: "ocr_timeout", message: "The provider took too long" }));
    expect(await createScannerApi(invoke).readText(PNG)).toEqual({
      kind: "failed",
      code: "ocr_timeout",
      message: "The provider took too long",
    });
  });

  it("separates a refused token from a token without the Mining scope", async () => {
    expect(
      await createScannerApi(fakeInvoke(() => jsonReply(401, { code: "unauthorized", message: "no" }))).readText(PNG),
    ).toEqual({ kind: "unauthorized" });
    expect(
      await createScannerApi(fakeInvoke(() => jsonReply(403, { code: "insufficient_scope", message: "no" }))).readText(
        PNG,
      ),
    ).toEqual({ kind: "forbidden" });
  });

  it("reports an unconfigured Scanner and a dead connection without throwing", async () => {
    const failWith = (payload: unknown) =>
      createScannerApi(
        fakeInvoke(() => {
          throw payload;
        }),
      ).readText(PNG);
    expect(await failWith({ kind: "notConfigured" })).toEqual({ kind: "notConfigured" });
    expect(await failWith({ kind: "noToken" })).toEqual({ kind: "noToken" });
    expect(await failWith({ kind: "network", message: "could not connect" })).toEqual({ kind: "unreachable" });
  });

  it("falls back to the status when an error has no body", async () => {
    const invoke = fakeInvoke(() => packResponse(500, "oops", "text/plain"));
    const outcome = await createScannerApi(invoke).readText(PNG);
    expect(outcome).toMatchObject({ kind: "failed", message: expect.stringContaining("500") });
  });
});

describe("testing the connection", () => {
  const test = (reply: () => Uint8Array) => createScannerApi(fakeInvoke(reply)).testConnection();

  it("is ok when the Mining routes answer with their list", async () => {
    expect(await test(() => jsonReply(200, [{ source: "Persona 5", count: 3 }]))).toEqual({ kind: "ok" });
    expect(await test(() => jsonReply(200, []))).toEqual({ kind: "ok" });
  });

  it("calls a route a Scanner token may use", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, []));
    await createScannerApi(invoke).testConnection();
    expect(invoke.calls[0]!.headers["x-vjt-path"]).toBe("/mining/sources");
    expect(invoke.calls[0]!.headers["x-vjt-method"]).toBe("GET");
  });

  it("uses the typed address and token when the settings window overrides them", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, []));
    await createScannerApi(invoke, { baseUrl: "http://a:1", token: "t" }).testConnection();
    expect(invoke.calls[0]!.headers["x-vjt-base-url"]).toBe("http://a:1");
    expect(invoke.calls[0]!.headers["x-vjt-token"]).toBe("t");
  });

  it("tells a bad token, a token without scope, a wrong server and a server error apart", async () => {
    expect(await test(() => jsonReply(401, { code: "unauthorized", message: "x" }))).toEqual({ kind: "unauthorized" });
    expect(await test(() => jsonReply(403, { code: "insufficient_scope", message: "x" }))).toEqual({ kind: "forbidden" });
    expect(await test(() => packResponse(404, "<html>", "text/html"))).toEqual({ kind: "notServer", status: 404 });
    expect(await test(() => packResponse(200, "<html>", "text/html"))).toEqual({ kind: "notServer", status: 200 });
    expect(await test(() => jsonReply(503, { code: "internal", message: "x" }))).toEqual({ kind: "failed", status: 503 });
  });

  it("reports an unreachable server, a missing address and a missing token", async () => {
    const failWith = (payload: unknown) =>
      createScannerApi(
        fakeInvoke(() => {
          throw payload;
        }),
      ).testConnection();
    expect(await failWith({ kind: "network", message: "could not connect" })).toEqual({ kind: "unreachable" });
    expect(await failWith({ kind: "notConfigured" })).toEqual({ kind: "notConfigured" });
    expect(await failWith({ kind: "noToken" })).toEqual({ kind: "noToken" });
  });
});
