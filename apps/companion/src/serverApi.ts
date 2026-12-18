// The Companion's calls to the Learner's server, over the typed client from @vjt/api-client.
// Every call goes through GM_xmlhttpRequest (gmFetch.ts), to the one address written into
// the script, with the Device Token as a bearer token. The panel asks this module for
// sentences, their media and for deleting one, and nothing else here knows about the page.

import { createApiClient, type ApiClient, type MinedSentence } from "@vjt/api-client";
import type { Gm } from "./gm.ts";
import { createGmFetch } from "./gmFetch.ts";
import type { TokenStore } from "./tokenStore.ts";

/** Why a call to the server did not give the Learner what they asked for. */
export type Trouble =
  /** No Device Token has been set yet. Nothing was sent. */
  | { status: "no-token" }
  /** The server refused the token (revoked, mistyped, for the wrong server, or without the scope). */
  | { status: "refused" }
  /** The server could not be reached. */
  | { status: "unreachable" }
  /** The server answered, but not with what was asked for. */
  | { status: "failed" };

/** A word's Mined Sentences, newest first. */
export type SentencesResult = { status: "ok"; sentences: MinedSentence[]; total: number } | Trouble;
/** A Snapshot or a Voice Clip, as the bytes the server stores. */
export type MediaResult = { status: "ok"; bytes: ArrayBuffer } | Trouble;
export type DeleteResult = { status: "ok" } | Trouble;

export interface ServerApi {
  /** The Mined Sentences that have the entry as a Target Word, newest first (the server's order). */
  listMinedSentences(entSeq: number): Promise<SentencesResult>;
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

/** Bytes from the server (checked by tag, as the bytes may come from another realm than this script's). */
const isBytes = (value: unknown): value is ArrayBuffer => Object.prototype.toString.call(value) === "[object ArrayBuffer]";

const troubleOf = (status: number): Trouble => ({ status: status === 401 || status === 403 ? "refused" : "failed" });

export function createServerApi({ gm, tokens, serverOrigin }: ServerApiOptions): ServerApi {
  const gmFetch = createGmFetch(gm, serverOrigin);
  const client: ApiClient = createApiClient({
    baseUrl: serverOrigin,
    fetch: async (request) => {
      const token = await tokens.get();
      if (token !== null) request.headers.set("Authorization", `Bearer ${token}`);
      return gmFetch(request);
    },
  });

  /** Runs one call: no token means nothing is sent; a call that cannot reach the server is "unreachable". */
  const call = async <T extends { status: "ok" }>(run: () => Promise<T | Trouble>): Promise<T | Trouble> => {
    if ((await tokens.get()) === null) return { status: "no-token" };
    try {
      return await run();
    } catch {
      return { status: "unreachable" };
    }
  };

  const media = (run: () => Promise<{ data?: unknown; response: Response }>) =>
    call<{ status: "ok"; bytes: ArrayBuffer }>(async () => {
      const { data, response } = await run();
      return isBytes(data) ? { status: "ok", bytes: data } : troubleOf(response.status);
    });

  return {
    listMinedSentences: (entSeq) =>
      call<{ status: "ok"; sentences: MinedSentence[]; total: number }>(async () => {
        const { data, response } = await client.GET("/mining/sentences", {
          params: { query: { entSeq, limit: SENTENCES_LIMIT } },
        });
        return data ? { status: "ok", sentences: data.items, total: data.total } : troubleOf(response.status);
      }),
    snapshot: (id) =>
      media(() => client.GET("/mining/sentences/{id}/snapshot", { params: { path: { id } }, parseAs: "arrayBuffer" })),
    voiceClip: (id) =>
      media(() => client.GET("/mining/sentences/{id}/voice-clip", { params: { path: { id } }, parseAs: "arrayBuffer" })),
    deleteMinedSentence: (id) =>
      call<{ status: "ok" }>(async () => {
        const { response } = await client.DELETE("/mining/sentences/{id}", { params: { path: { id } } });
        return response.ok ? { status: "ok" } : troubleOf(response.status);
      }),
  };
}
