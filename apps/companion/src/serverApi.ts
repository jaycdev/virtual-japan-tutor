// The Companion's calls to the Learner's server. Every call goes through GM_xmlhttpRequest
// (gmRequest.ts), to the one address written into the script, with the Device Token as a
// bearer token in a plain headers object. The panel asks this module for sentences, their
// media and for deleting one, and nothing else here knows about the page.
//
// It reads the four routes it needs by hand rather than through the typed client in
// @vjt/api-client: that client builds Request and Headers objects, which the page's own scripts
// can patch, and the token passes through them. The shapes come from the client's types.

import type { MinedSentence } from "@vjt/api-client";
import { GmUnavailableError, type Gm } from "./gm.ts";
import { createServerCall, type ServerAnswer } from "./gmRequest.ts";
import type { TokenStore } from "./tokenStore.ts";

/** Why a call to the server did not give the Learner what they asked for. */
export type Trouble =
  /** No Device Token has been set yet. Nothing was sent. */
  | { status: "no-token" }
  /** The server refused the token (revoked, mistyped, for the wrong server, or without the scope). */
  | { status: "refused" }
  /** The server could not be reached. */
  | { status: "unreachable" }
  /** The userscript manager did not provide a function the Companion needs (a permission is missing). */
  | { status: "no-grant" }
  /** The server answered, but not with what was asked for. */
  | { status: "failed" };

/** A page of a word's Mined Sentences, newest first. */
export type SentencesResult = { status: "ok"; sentences: MinedSentence[]; total: number } | Trouble;
/** A Snapshot or a Voice Clip, as the bytes the server stores. */
export type MediaResult = { status: "ok"; bytes: ArrayBuffer } | Trouble;
export type DeleteResult = { status: "ok" } | Trouble;

export interface ServerApi {
  /** Mined Sentences that have the entry as a Target Word, newest first (the server's order), from `offset`. */
  listMinedSentences(entSeq: number, offset?: number): Promise<SentencesResult>;
  /** The sentence's Snapshot (WebP). */
  snapshot(id: string): Promise<MediaResult>;
  /** The sentence's Voice Clip (Ogg Opus). */
  voiceClip(id: string): Promise<MediaResult>;
  /** Deletes the sentence (scope `mining:delete`). */
  deleteMinedSentence(id: string): Promise<DeleteResult>;
}

export interface ServerApiOptions {
  gm: Gm;
  tokens: TokenStore;
  /** The server's origin, as written into the script. */
  serverOrigin: string;
}

/** How many sentences are asked for in one call: the server's largest page. */
export const SENTENCES_LIMIT = 200;

const troubleOf = (status: number): Trouble => ({ status: status === 401 || status === 403 ? "refused" : "failed" });

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object";

/** A sentence as the server lists it, with the fields the panel reads checked. */
function isMinedSentence(value: unknown): value is MinedSentence {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.text === "string" &&
    typeof value.source === "string" &&
    Array.isArray(value.targets) &&
    value.targets.every((t) => isRecord(t) && typeof t.spelling === "string") &&
    (value.translation === null || typeof value.translation === "string") &&
    typeof value.hasSnapshot === "boolean" &&
    typeof value.hasVoiceClip === "boolean"
  );
}

function sentencesOf(answer: ServerAnswer): SentencesResult {
  if (answer.status !== 200) return troubleOf(answer.status);
  try {
    const page: unknown = JSON.parse(new TextDecoder().decode(answer.bytes));
    if (isRecord(page) && Array.isArray(page.items) && page.items.every(isMinedSentence) && typeof page.total === "number") {
      return { status: "ok", sentences: page.items, total: page.total };
    }
  } catch {
    // Not JSON: it is not a page of sentences.
  }
  return { status: "failed" };
}

export function createServerApi({ gm, tokens, serverOrigin }: ServerApiOptions): ServerApi {
  const call = createServerCall(gm, serverOrigin);

  /** Runs one call with the token: none means nothing is sent, and what goes wrong becomes a Trouble. */
  const withToken = async <T>(run: (token: string) => Promise<T | Trouble>): Promise<T | Trouble> => {
    try {
      const token = await tokens.get();
      if (token === null) return { status: "no-token" };
      return await run(token);
    } catch (error) {
      return { status: error instanceof GmUnavailableError ? "no-grant" : "unreachable" };
    }
  };
  const send = (method: "GET" | "DELETE", path: string, token: string) =>
    call({ method, url: `${serverOrigin}${path}`, headers: { Authorization: `Bearer ${token}` } });
  const bytesOf = (answer: ServerAnswer): MediaResult =>
    answer.status === 200 ? { status: "ok", bytes: answer.bytes } : troubleOf(answer.status);

  return {
    listMinedSentences: (entSeq, offset = 0) =>
      withToken(async (token) => {
        const query = new URLSearchParams({ entSeq: String(entSeq), limit: String(SENTENCES_LIMIT) });
        if (offset > 0) query.set("offset", String(offset));
        return sentencesOf(await send("GET", `/mining/sentences?${query}`, token));
      }),
    snapshot: (id) =>
      withToken(async (token) => bytesOf(await send("GET", `/mining/sentences/${encodeURIComponent(id)}/snapshot`, token))),
    voiceClip: (id) =>
      withToken(async (token) => bytesOf(await send("GET", `/mining/sentences/${encodeURIComponent(id)}/voice-clip`, token))),
    deleteMinedSentence: (id) =>
      withToken<{ status: "ok" }>(async (token) => {
        const answer = await send("DELETE", `/mining/sentences/${encodeURIComponent(id)}`, token);
        return answer.status >= 200 && answer.status < 300 ? { status: "ok" } : troubleOf(answer.status);
      }),
  };
}
