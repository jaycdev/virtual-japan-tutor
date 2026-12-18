// A `fetch` for the generated API client that goes through Rust.
//
// The server has no CORS rules and the Device Token must not sit in a webview, so a request
// is handed to the `api_request` command (src-tauri/src/http.rs), which adds the saved
// address and token and calls the server. Only the method, the path and two headers cross;
// the host in the request's URL is ignored.

import type { Invoke } from "../ipc/bridge.ts";
import type { ApiErrorPayload } from "../ipc/types.ts";

/** The client's base URL. A placeholder: Rust replaces it with the saved server address. */
export const PLACEHOLDER_ORIGIN = "http://scanner.invalid";

/** The settings window may test an address and token it has typed but not saved yet. */
export interface RequestOverride {
  baseUrl?: string;
  token?: string;
}

export type TransportFailure = "notConfigured" | "noToken" | "tokenUnreadable" | "badRequest" | "network";

/** The request never reached a server answer: not set up, or the connection failed. */
export class TransportError extends Error {
  readonly failure: TransportFailure;

  constructor(failure: TransportFailure, message: string = failure) {
    super(message);
    this.name = "TransportError";
    this.failure = failure;
  }
}

function toTransportError(error: unknown): TransportError {
  if (typeof error === "object" && error !== null && "kind" in error) {
    const payload = error as ApiErrorPayload;
    switch (payload.kind) {
      case "notConfigured":
      case "noToken":
        return new TransportError(payload.kind);
      case "tokenUnreadable":
      case "badRequest":
      case "network":
        return new TransportError(payload.kind, payload.message);
    }
  }
  return new TransportError("network", error instanceof Error ? error.message : String(error));
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/** Reads Rust's packed reply: a 4-byte big-endian length, that many bytes of JSON, the body. */
export function unpackResponse(packed: ArrayBuffer | Uint8Array): Response {
  const bytes = packed instanceof Uint8Array ? packed : new Uint8Array(packed);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headLength = view.getUint32(0, false);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headLength))) as {
    status: number;
    contentType: string | null;
  };
  const body = bytes.subarray(4 + headLength);
  const headers = new Headers();
  if (head.contentType) headers.set("content-type", head.contentType);
  return new Response(NULL_BODY_STATUSES.has(head.status) ? null : body.slice(), {
    status: head.status,
    headers,
  });
}

export function createTauriFetch(invoke: Invoke, override: RequestOverride = {}) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const body = new Uint8Array(await request.arrayBuffer());
    const headers: Record<string, string> = {
      "x-vjt-method": request.method,
      "x-vjt-path": `${url.pathname}${url.search}`,
    };
    const contentType = request.headers.get("content-type");
    if (contentType) headers["x-vjt-content-type"] = contentType;
    const accept = request.headers.get("accept");
    if (accept) headers["x-vjt-accept"] = accept;
    if (override.baseUrl) headers["x-vjt-base-url"] = override.baseUrl;
    if (override.token) headers["x-vjt-token"] = override.token;

    let packed: unknown;
    try {
      packed = await invoke("api_request", body, { headers });
    } catch (error) {
      throw toTransportError(error);
    }
    return unpackResponse(packed as ArrayBuffer | Uint8Array);
  };
}
