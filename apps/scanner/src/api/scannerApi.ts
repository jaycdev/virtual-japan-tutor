// The Scanner's calls to the server, through the generated API client and Rust's `api_request`.
// Each call turns the many ways a request can end into a small set of outcomes the picker and
// the settings window can word in the Interface Language.

import {
  createApiClient,
  type ApiClient,
  type MaruMoriStudyList,
  type MaruMoriStudyListAddItem,
  type MinedSentence,
  type MinedSentenceTarget,
  type MinedSource,
} from "@vjt/api-client";
import { buildSentenceForm, translatePlain, type SentenceFormInput } from "@vjt/core";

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
  /** The Credential Manager would not give the saved token up. */
  | { kind: "tokenUnreadable"; message: string }
  /** 401: the token is wrong or revoked. */
  | { kind: "unauthorized" }
  /** 403: the token cannot use Mining. */
  | { kind: "forbidden" }
  | { kind: "unreachable" };

/** How saving a Mined Sentence ended. */
export type SaveOutcome =
  /** Saved as a new sentence (201), or merged into the one the Learner had (200). */
  | { kind: "saved"; sentence: MinedSentence; merged: boolean }
  /** 409: the Learner already has this text from this Source; merging is their call. */
  | { kind: "duplicate"; existing: MinedSentence }
  /** The server refused it (400 `too_many_targets`, `snapshot_*`, ..., 413, or an error). */
  | { kind: "rejected"; status: number; code: string | undefined; message: string }
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  | { kind: "tokenUnreadable"; message: string }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "unreachable" };

/** The Sources the Learner already has, for the Source box's suggestions. */
export type SourcesOutcome = { kind: "ok"; sources: MinedSource[] } | { kind: "failed" };

/** The Learner's MaruMori Study Lists, for the picker's list chooser (ADR 0018). */
export type StudyListsOutcome =
  | { kind: "ok"; lists: MaruMoriStudyList[] }
  /** 409 `marumori_not_connected`: the Learner has no MaruMori key, so the option is hidden. */
  | { kind: "notConnected" }
  /** 409 `marumori_key_unreadable`: a key is stored but cannot be read; it must be entered again. */
  | { kind: "keyUnreadable" }
  /** 502 `marumori_auth`: MaruMori refused the key. */
  | { kind: "refused" }
  /** MaruMori failed (another 502 `marumori_*`), or the server could not be asked. Worth a retry. */
  | { kind: "failed" };

/** Why adding Target Words failed as a whole, when the server said why. */
export type StudyListAddFailure =
  /** 409 `marumori_not_connected`. */
  | "notConnected"
  /** 409 `marumori_key_unreadable`. */
  | "keyUnreadable"
  /** 502 `marumori_auth`: MaruMori refused the key. */
  | "refused"
  /** 400 `invalid_list_key`: the list is not one of the Learner's vocabulary lists (any more). */
  | "invalidList"
  | "other";

/**
 * How adding Target Words to a Study List ended. Per word, `added`, `not_found` or `failed`;
 * the call as a whole failing is its own outcome, and never costs the Learner the Mined Sentence.
 */
export type StudyListAddOutcome =
  | { kind: "ok"; results: MaruMoriStudyListAddItem[] }
  | { kind: "failed"; reason: StudyListAddFailure };

/** How a connection test ended. */
export type ConnectionOutcome =
  | { kind: "ok" }
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  | { kind: "tokenUnreadable"; message: string }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "unreachable" }
  /** Something answered, but not like this server's Mining routes. */
  | { kind: "notServer"; status: number }
  | { kind: "failed"; status: number };

interface ErrorBody {
  code?: string;
  message?: string;
  existing?: MinedSentence;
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
function transportOutcome(
  error: unknown,
): { kind: "notConfigured" | "noToken" | "unreachable" } | { kind: "tokenUnreadable"; message: string } {
  if (error instanceof TransportError) {
    if (error.failure === "notConfigured" || error.failure === "noToken") return { kind: error.failure };
    if (error.failure === "tokenUnreadable") return { kind: "tokenUnreadable", message: error.message };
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
     * Saves a Mined Sentence (`POST /mining/sentences`, multipart, ADR 0019). With `merge` it
     * adds to the sentence the server reported as a duplicate (200) instead of being refused.
     */
    async saveSentence(input: SentenceFormInput): Promise<SaveOutcome> {
      try {
        const form = buildSentenceForm(input);
        const { data, error, response } = await client.POST("/mining/sentences", {
          // The typed body names the fields; the FormData is what goes on the wire.
          body: { text: input.text, source: input.source, targets: form.get("targets") as string },
          bodySerializer: () => form,
        });
        if (data) return { kind: "saved", sentence: data, merged: response.status === 200 };
        const body = errorBody(error);
        if (response.status === 401) return { kind: "unauthorized" };
        if (response.status === 403) return { kind: "forbidden" };
        if (response.status === 409 && body.code === "duplicate_mined_sentence" && body.existing) {
          return { kind: "duplicate", existing: body.existing };
        }
        return {
          kind: "rejected",
          status: response.status,
          // The server's limit on a request's size answers before it can name a code.
          code: body.code ?? (response.status === 413 ? "payload_too_large" : undefined),
          message:
            body.message ??
            (response.status === 413 ? translatePlain("en", "errors.payload_too_large") : `status ${response.status}`),
        };
      } catch (error) {
        return transportOutcome(error);
      }
    },

    /** The Sources already in use (`GET /mining/sources`). Only suggestions: failing is harmless. */
    async listSources(): Promise<SourcesOutcome> {
      try {
        const { data } = await client.GET("/mining/sources");
        return data ? { kind: "ok", sources: data } : { kind: "failed" };
      } catch {
        return { kind: "failed" };
      }
    },

    /** The Learner's MaruMori Study Lists (`GET /mining/marumori/study-lists`). */
    async listStudyLists(): Promise<StudyListsOutcome> {
      try {
        const { data, error, response } = await client.GET("/mining/marumori/study-lists");
        if (data) return { kind: "ok", lists: data };
        const code = errorBody(error).code;
        if (response.status === 409 && code === "marumori_not_connected") return { kind: "notConnected" };
        if (response.status === 409 && code === "marumori_key_unreadable") return { kind: "keyUnreadable" };
        if (response.status === 502 && code === "marumori_auth") return { kind: "refused" };
        return { kind: "failed" };
      } catch {
        return { kind: "failed" };
      }
    },

    /**
     * Adds Target Words to one of the Learner's Study Lists (`POST /mining/marumori/study-list-items`).
     * Only called after the Mined Sentence is saved; whatever happens here, it stays saved.
     */
    async addToStudyList(listKey: string, targets: readonly MinedSentenceTarget[]): Promise<StudyListAddOutcome> {
      try {
        const { data, error, response } = await client.POST("/mining/marumori/study-list-items", {
          body: { listKey, targets: [...targets] },
        });
        if (data) return { kind: "ok", results: data.results };
        const code = errorBody(error).code;
        if (response.status === 409 && code === "marumori_not_connected") return { kind: "failed", reason: "notConnected" };
        if (response.status === 409 && code === "marumori_key_unreadable") return { kind: "failed", reason: "keyUnreadable" };
        if (response.status === 502 && code === "marumori_auth") return { kind: "failed", reason: "refused" };
        if (response.status === 400 && code === "invalid_list_key") return { kind: "failed", reason: "invalidList" };
        return { kind: "failed", reason: "other" };
      } catch {
        return { kind: "failed", reason: "other" };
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
