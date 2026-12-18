// Where the Companion keeps the Device Token: in the userscript manager's own storage for
// this script (GM_setValue), on this browser only. The Learner pastes it once (settings.ts).
// It is never written anywhere else, never put in the script, and never logged.

import type { Gm } from "./gm.ts";

const KEY = "deviceToken";

export interface TokenStore {
  /** The token, or null when none has been set. */
  get(): Promise<string | null>;
  /** Keeps `token` (trimmed); an empty one forgets it. */
  set(token: string): Promise<void>;
}

export function createTokenStore(gm: Gm): TokenStore {
  return {
    async get() {
      const value = (await gm.getValue(KEY, null))?.trim();
      return value ? value : null;
    },
    async set(token) {
      await gm.setValue(KEY, token.trim() === "" ? null : token.trim());
    },
  };
}
