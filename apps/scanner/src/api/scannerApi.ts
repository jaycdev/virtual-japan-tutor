// The Scanner's calls to the server, through the generated API client and Rust's `api_request`.
// Each call turns the many ways a request can end into a small set of outcomes the picker and
// the settings window can word in the Interface Language.

import { createApiClient, type ApiClient } from "@vjt/api-client";

import type { Invoke } from "../ipc/bridge.ts";
import { createTauriFetch, PLACEHOLDER_ORIGIN, TransportError, type RequestOverride } from "./tauriFetch.ts";

/** How reading the text off a picture ended. Empty text is a valid answer, not a failure. */
export type OcrOutcome =
  | { kind: "text"; text: string }
  /** The picture had no text in it. */
  | { kind: "empty" }
  /** No AI Provider is assigned to the `ocr` task (409 `ocr_not_assigned`). */
  | { kind: "notAssigned" }
  /** The provider failed (502 `ocr_*`) or the server refused the picture. */
  | { kind: "failed"; code: string | undefined; message: string }
  /** The Scanner has no server address yet. */
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  /** 401: the token is wrong or revoked. */
  | { kind: "unauthorized" }
  /** 403: the token cannot use Mining. */
  | { kind: "forbidden" }
  | { kind: "unreachable" };

/** How a connection test ended. */
export type ConnectionOutcome =
  | { kind: "ok" }
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "unreachable" }
  /** Something answered, but not like this server's Mining routes. */
  | { kind: "notServer"; status: number }
  | { kind: "failed"; status: number };

interface ErrorBody {
  code?: string;
  message?: string;
}

function errorBody(error: unknown): ErrorBody {
  return typeof error === "object" && error !== null ? (error as ErrorBody) : {};
}

function isJsonArray(text: unknown): boolean {
  if (typeof text !== "string") return false;
  try {
    return Array.isArray(JSON.parse(text));
  } catch {
    return false;
  }
}

/** The outcomes for a request that never got an answer. */
function transportOutcome(error: unknown): { kind: "notConfigured" | "noToken" | "unreachable" } {
  if (error instanceof TransportError) {
    if (error.failure === "notConfigured" || error.failure === "noToken") return { kind: error.failure };
  }
  return { kind: "unreachable" };
}

/** The picture goes in a multipart form, as the server's OCR route takes it. */
function ocrForm(png: Uint8Array): FormData {
  const form = new FormData();
  form.set("image", new Blob([png as BlobPart], { type: "image/png" }), "box.png");
  return form;
}

export function createScannerApi(invoke: Invoke, override?: RequestOverride) {
  const client: ApiClient = createApiClient({
    baseUrl: PLACEHOLDER_ORIGIN,
    fetch: createTauriFetch(invoke, override),
  });

  return {
    client,

    /** Reads the Japanese text in the box's PNG (`POST /mining/ocr`). */
    async readText(png: Uint8Array): Promise<OcrOutcome> {
      try {
        const form = ocrForm(png);
        const { data, error, response } = await client.POST("/mining/ocr", {
          // The typed body names the field; the FormData is what goes on the wire.
          body: { image: "" },
          bodySerializer: () => form,
        });
        if (data) {
          const text = data.text.trim();
          return text === "" ? { kind: "empty" } : { kind: "text", text };
        }
        const body = errorBody(error);
        if (response.status === 401) return { kind: "unauthorized" };
        if (response.status === 403) return { kind: "forbidden" };
        if (response.status === 409 && body.code === "ocr_not_assigned") return { kind: "notAssigned" };
        return {
          kind: "failed",
          code: body.code,
          message: body.message ?? `status ${response.status}`,
        };
      } catch (error) {
        return transportOutcome(error);
      }
    },

    /**
     * Checks the address and the token work, with a route a Scanner token may call
     * (`GET /mining/sources`, scope mining:read). 401 is a token the server does not know;
     * 403 a token without the Mining scope.
     */
    async testConnection(): Promise<ConnectionOutcome> {
      try {
        // Read as text: another service answering 200 with a web page must be a "wrong
        // server", not a JSON parse failure.
        const { data, response } = await client.GET("/mining/sources", { parseAs: "text" });
        if (response.status === 401) return { kind: "unauthorized" };
        if (response.status === 403) return { kind: "forbidden" };
        if (response.ok) {
          // This server answers with the list of Sources.
          return isJsonArray(data) ? { kind: "ok" } : { kind: "notServer", status: response.status };
        }
        if (response.status === 404) return { kind: "notServer", status: response.status };
        return { kind: "failed", status: response.status };
      } catch (error) {
        return transportOutcome(error);
      }
    },
  };
}

export type ScannerApi = ReturnType<typeof createScannerApi>;
