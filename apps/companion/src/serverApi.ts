// The Companion's calls to the Learner's server, over the typed client from @vjt/api-client.
// Every call goes through GM_xmlhttpRequest (gmFetch.ts), to the one address written into
// the script, with the Device Token as a bearer token. This is the seam part 2 builds on:
// the panel asks this module for sentences and for deleting one, and nothing else here
// knows about the page.

import { createApiClient, type ApiClient } from "@vjt/api-client";
import type { Gm } from "./gm.ts";
import { createGmFetch } from "./gmFetch.ts";
import type { TokenStore } from "./tokenStore.ts";

/** What asking the server about one word came to. */
export type CountResult =
  | { status: "ok"; total: number }
  /** No Device Token has been set yet. Nothing was sent. */
  | { status: "no-token" }
  /** The server refused the token (revoked, mistyped, or for the wrong server). */
  | { status: "refused" }
  /** The server could not be reached. */
  | { status: "unreachable" }
  /** The server answered, but not with a page of sentences. */
  | { status: "failed" };

export interface ServerApi {
  /** How many Mined Sentences have the entry as a Target Word. */
  countMinedSentences(entSeq: number): Promise<CountResult>;
}

export interface ServerApiOptions {
  gm: Gm;
  tokens: TokenStore;
  /** The server's origin, as written into the script. */
  serverOrigin: string;
}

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

  return {
    async countMinedSentences(entSeq) {
      if ((await tokens.get()) === null) return { status: "no-token" };
      try {
        const { data, response } = await client.GET("/mining/sentences", { params: { query: { entSeq, limit: 1 } } });
        if (data) return { status: "ok", total: data.total };
        return { status: response.status === 401 || response.status === 403 ? "refused" : "failed" };
      } catch {
        return { status: "unreachable" };
      }
    },
  };
}
