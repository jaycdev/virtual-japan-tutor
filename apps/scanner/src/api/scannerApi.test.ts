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
    expect(await failWith({ kind: "tokenUnreadable", message: "access denied" })).toEqual({
      kind: "tokenUnreadable",
      message: "access denied",
    });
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
    expect(await failWith({ kind: "tokenUnreadable", message: "access denied" })).toEqual({
      kind: "tokenUnreadable",
      message: "access denied",
    });
  });
});

const SAVED = {
  id: "ms-1",
  text: "猫が好きです。",
  source: "Some Game",
  targets: [{ entSeq: 1467640, spelling: "猫" }],
  translation: null,
  hasSnapshot: true,
  hasVoiceClip: true,
  createdAt: "2026-12-18T10:00:00Z",
  updatedAt: "2026-12-18T10:00:00Z",
};

const SAVE_INPUT = {
  text: "猫が好きです。",
  source: "Some Game",
  targets: [{ entSeq: 1467640, spelling: "猫" }],
  snapshot: new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: "image/webp" }),
  voiceClip: new Blob([new Uint8Array([0x4f, 0x67, 0x67, 0x53])], { type: "audio/ogg" }),
};

describe("saving a Mined Sentence", () => {
  it("posts every field as multipart to /mining/sentences, the flags as strings", async () => {
    const invoke = fakeInvoke(() => jsonReply(201, SAVED));
    const outcome = await createScannerApi(invoke).saveSentence(SAVE_INPUT);
    expect(outcome).toEqual({ kind: "saved", sentence: SAVED, merged: false });

    const call = invoke.calls[0]!;
    expect(call.headers["x-vjt-method"]).toBe("POST");
    expect(call.headers["x-vjt-path"]).toBe("/mining/sentences");
    expect(call.headers["x-vjt-content-type"]).toMatch(/^multipart\/form-data; boundary=/);
    const body = bodyText(call.args);
    const field = (name: string) => new RegExp(`name="${name}"\r\n\r\n([^\r]*)\r\n`).exec(body)?.[1];
    expect(Buffer.from(field("text") ?? "", "latin1").toString("utf8")).toBe("猫が好きです。");
    expect(field("source")).toBe("Some Game");
    expect(JSON.parse(Buffer.from(field("targets") ?? "", "latin1").toString("utf8"))).toEqual(SAVE_INPUT.targets);
    expect(field("merge")).toBe("false");
    expect(field("replaceSnapshot")).toBe("false");
    expect(field("replaceVoiceClip")).toBe("false");
    expect(body).toContain('name="snapshot"; filename="snapshot.webp"');
    expect(body).toContain("Content-Type: image/webp");
    expect(body).toContain('name="voiceClip"; filename="voice-clip.ogg"');
    expect(body).toContain("Content-Type: audio/ogg");
    expect(body).toContain("OggS");
  });

  it("leaves the Voice Clip out when there is none", async () => {
    const invoke = fakeInvoke(() => jsonReply(201, { ...SAVED, hasVoiceClip: false }));
    await createScannerApi(invoke).saveSentence({ ...SAVE_INPUT, voiceClip: undefined });
    expect(bodyText(invoke.calls[0]!.args)).not.toContain('name="voiceClip"');
  });

  it("says a 200 is a merge", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, SAVED));
    expect(await createScannerApi(invoke).saveSentence({ ...SAVE_INPUT, merge: true, replaceVoiceClip: true })).toEqual({
      kind: "saved",
      sentence: SAVED,
      merged: true,
    });
    const body = bodyText(invoke.calls[0]!.args);
    expect(body).toMatch(/name="merge"\r\n\r\ntrue\r\n/);
    expect(body).toMatch(/name="replaceVoiceClip"\r\n\r\ntrue\r\n/);
    expect(body).toMatch(/name="replaceSnapshot"\r\n\r\nfalse\r\n/);
  });

  it("hands back the sentence the server says is a duplicate", async () => {
    const invoke = fakeInvoke(() =>
      jsonReply(409, { code: "duplicate_mined_sentence", message: "duplicate", existing: SAVED }),
    );
    expect(await createScannerApi(invoke).saveSentence(SAVE_INPUT)).toEqual({ kind: "duplicate", existing: SAVED });
  });

  it("returns a refusal with its code and the server's words", async () => {
    const invoke = fakeInvoke(() => jsonReply(400, { code: "too_many_targets", message: "at most 50" }));
    expect(await createScannerApi(invoke).saveSentence(SAVE_INPUT)).toEqual({
      kind: "rejected",
      status: 400,
      code: "too_many_targets",
      message: "at most 50",
    });
  });

  it("calls a 413 with no body too large", async () => {
    const invoke = fakeInvoke(() => packResponse(413, "too big", "text/plain"));
    expect(await createScannerApi(invoke).saveSentence(SAVE_INPUT)).toEqual({
      kind: "rejected",
      status: 413,
      code: "payload_too_large",
      message: "Request body too large",
    });
  });

  it("does not take a 409 without a sentence for a duplicate", async () => {
    const invoke = fakeInvoke(() => jsonReply(409, { code: "duplicate_mined_sentence", message: "duplicate" }));
    expect(await createScannerApi(invoke).saveSentence(SAVE_INPUT)).toMatchObject({ kind: "rejected", status: 409 });
  });

  it("separates a refused token, a token without scope, a missing setup and a dead connection", async () => {
    const save = (reply: () => unknown) => createScannerApi(fakeInvoke(reply as () => Uint8Array)).saveSentence(SAVE_INPUT);
    expect(await save(() => jsonReply(401, { code: "unauthorized", message: "no" }))).toEqual({ kind: "unauthorized" });
    expect(await save(() => jsonReply(403, { code: "insufficient_scope", message: "no" }))).toEqual({ kind: "forbidden" });
    expect(
      await save(() => {
        throw { kind: "noToken" };
      }),
    ).toEqual({ kind: "noToken" });
    expect(
      await save(() => {
        throw { kind: "notConfigured" };
      }),
    ).toEqual({ kind: "notConfigured" });
    expect(
      await save(() => {
        throw { kind: "network", message: "reset" };
      }),
    ).toEqual({ kind: "unreachable" });
  });
});

describe("listing the Sources", () => {
  it("returns the Sources the Learner already uses", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, [{ source: "Persona 5", count: 3 }, { source: "", count: 1 }]));
    const outcome = await createScannerApi(invoke).listSources();
    expect(outcome).toEqual({ kind: "ok", sources: [{ source: "Persona 5", count: 3 }, { source: "", count: 1 }] });
    expect(invoke.calls[0]!.headers["x-vjt-path"]).toBe("/mining/sources");
  });

  it("is only a missing suggestion list when it fails", async () => {
    expect(await createScannerApi(fakeInvoke(() => jsonReply(500, { code: "internal", message: "x" }))).listSources()).toEqual({
      kind: "failed",
    });
    expect(
      await createScannerApi(
        fakeInvoke(() => {
          throw { kind: "network", message: "x" };
        }),
      ).listSources(),
    ).toEqual({ kind: "failed" });
  });
});

describe("the MaruMori Study Lists", () => {
  const lists = [
    { key: "StudyLists/1", title: "Nouns" },
    { key: "StudyLists/2", title: "Verbs" },
  ];

  it("lists them with a GET to /mining/marumori/study-lists", async () => {
    const invoke = fakeInvoke(() => jsonReply(200, lists));
    expect(await createScannerApi(invoke).listStudyLists()).toEqual({ kind: "ok", lists });
    expect(invoke.calls[0]!.headers["x-vjt-method"]).toBe("GET");
    expect(invoke.calls[0]!.headers["x-vjt-path"]).toBe("/mining/marumori/study-lists");
  });

  it("is not connected on a 409 marumori_not_connected, and failed on anything else", async () => {
    const answer = (status: number, body: unknown) => createScannerApi(fakeInvoke(() => jsonReply(status, body))).listStudyLists();
    expect(await answer(409, { code: "marumori_not_connected", message: "x" })).toEqual({ kind: "notConnected" });
    expect(await answer(409, { code: "something_else", message: "x" })).toEqual({ kind: "failed" });
    expect(await answer(502, { code: "marumori_unavailable", message: "x" })).toEqual({ kind: "failed" });
    expect(await answer(401, { code: "unauthorized", message: "x" })).toEqual({ kind: "failed" });
    expect(
      await createScannerApi(
        fakeInvoke(() => {
          throw { kind: "network", message: "x" };
        }),
      ).listStudyLists(),
    ).toEqual({ kind: "failed" });
  });

  it("adds Target Words with a POST of the list and the words to /mining/marumori/study-list-items", async () => {
    const results = [
      { entSeq: 1, spelling: "猫", status: "added", marumoriUrl: "https://marumori.io/a" },
      { entSeq: 2, spelling: "犬", status: "not_found", marumoriUrl: "https://marumori.io/b" },
    ];
    const invoke = fakeInvoke(() => jsonReply(200, { results }));
    const targets = [
      { entSeq: 1, spelling: "猫" },
      { entSeq: 2, spelling: "犬" },
    ];
    expect(await createScannerApi(invoke).addToStudyList("StudyLists/1", targets)).toEqual({ kind: "ok", results });
    const call = invoke.calls[0]!;
    expect(call.headers["x-vjt-method"]).toBe("POST");
    expect(call.headers["x-vjt-path"]).toBe("/mining/marumori/study-list-items");
    expect(call.headers["x-vjt-content-type"]).toContain("application/json");
    expect(JSON.parse(Buffer.from(call.args as Uint8Array).toString("utf8"))).toEqual({ listKey: "StudyLists/1", targets });
  });

  it("is key unreadable on a 409 marumori_key_unreadable and refused on a 502 marumori_auth", async () => {
    const answer = (status: number, body: unknown) => createScannerApi(fakeInvoke(() => jsonReply(status, body))).listStudyLists();
    expect(await answer(409, { code: "marumori_key_unreadable", message: "x" })).toEqual({ kind: "keyUnreadable" });
    expect(await answer(502, { code: "marumori_auth", message: "x" })).toEqual({ kind: "refused" });
    // Another 502 is only worth a retry.
    expect(await answer(502, { code: "marumori_timeout", message: "x" })).toEqual({ kind: "failed" });
  });

  it("keeps maybeAdded on the words the server could not confirm", async () => {
    const results = [{ entSeq: 1, spelling: "猫", status: "failed", marumoriUrl: "https://marumori.io/a", maybeAdded: true }];
    const invoke = fakeInvoke(() => jsonReply(200, { results }));
    expect(await createScannerApi(invoke).addToStudyList("k", [{ entSeq: 1, spelling: "猫" }])).toEqual({ kind: "ok", results });
  });

  it("fails as a whole with the reason the server gives, or a dead connection", async () => {
    const targets = [{ entSeq: 1, spelling: "猫" }];
    const answer = (status: number, body: unknown) =>
      createScannerApi(fakeInvoke(() => jsonReply(status, body))).addToStudyList("k", targets);
    expect(await answer(400, { code: "invalid_list_key", message: "x" })).toEqual({ kind: "failed", reason: "invalidList" });
    expect(await answer(400, { code: "invalid_targets", message: "x" })).toEqual({ kind: "failed", reason: "other" });
    expect(await answer(409, { code: "marumori_not_connected", message: "x" })).toEqual({ kind: "failed", reason: "notConnected" });
    expect(await answer(409, { code: "marumori_key_unreadable", message: "x" })).toEqual({ kind: "failed", reason: "keyUnreadable" });
    expect(await answer(502, { code: "marumori_auth", message: "x" })).toEqual({ kind: "failed", reason: "refused" });
    expect(await answer(500, { code: "internal", message: "x" })).toEqual({ kind: "failed", reason: "other" });
    expect(
      await createScannerApi(
        fakeInvoke(() => {
          throw { kind: "network", message: "x" };
        }),
      ).addToStudyList("k", targets),
    ).toEqual({ kind: "failed", reason: "other" });
  });
});
