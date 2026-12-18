// The userscript manager's own functions (Tampermonkey, Violentmonkey), behind one small
// interface, so everything else in the Companion runs the same against a fake in tests.
// The manager provides them to the script under the names in the @grant lines of src/header.ts;
// gmGlobals.ts finds them by those names.

/** What GM_xmlhttpRequest is given. The Companion asks for bytes, so any answer survives. */
export interface GmRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  data?: string;
  responseType: "arraybuffer";
  timeout?: number;
  onload(response: GmResponse): void;
  onerror(response?: unknown): void;
  ontimeout(response?: unknown): void;
  onabort?(response?: unknown): void;
}

export interface GmResponse {
  /** 0 when the request never got an answer. */
  status: number;
  statusText?: string;
  /** "Name: value" lines, as the manager gives them. */
  responseHeaders?: string;
  response?: ArrayBuffer | null;
  finalUrl?: string;
}

/** The id the manager gives a menu command, to take it away again. */
export type MenuCommandId = unknown;

export interface Gm {
  xmlHttpRequest(request: GmRequest): void;
  /** What the manager keeps for this script on this browser, or `fallback`. */
  getValue(key: string, fallback: string | null): Promise<string | null>;
  setValue(key: string, value: string | null): Promise<void>;
  /** Adds an entry to the manager's menu for this script. */
  registerMenuCommand(name: string, onClick: () => void): MenuCommandId;
  /** Takes an entry away again, when the manager can; false when it cannot (the entry stays as it was). */
  unregisterMenuCommand(id: MenuCommandId): boolean;
}

/** The functions the manager provides, as they are named in @grant. A missing one is undefined. */
export interface GmGlobals {
  GM_xmlhttpRequest?: ((request: GmRequest) => unknown) | undefined;
  GM_getValue?: ((key: string, fallback?: unknown) => unknown) | undefined;
  GM_setValue?: ((key: string, value: unknown) => unknown) | undefined;
  GM_registerMenuCommand?: ((name: string, onClick: () => void) => unknown) | undefined;
  GM_unregisterMenuCommand?: ((id: unknown) => unknown) | undefined;
}

/** Thrown when the script runs somewhere a manager function it needs is not (a grant is missing, or no manager at all). */
export class GmUnavailableError extends Error {
  constructor(readonly functionName: string) {
    super(`${functionName} is not available: run this as a userscript, with its permissions granted`);
  }
}

/**
 * The manager's functions from `globals`. A function the manager did not provide fails where it
 * is used, with GmUnavailableError, rather than at start-up. Values are stored as strings or
 * removed (null).
 */
export function gmFrom(globals: GmGlobals): Gm {
  return {
    xmlHttpRequest(request) {
      const { GM_xmlhttpRequest: send } = globals;
      if (typeof send !== "function") throw new GmUnavailableError("GM_xmlhttpRequest");
      send(request);
    },
    async getValue(key, fallback) {
      const { GM_getValue: get } = globals;
      if (typeof get !== "function") throw new GmUnavailableError("GM_getValue");
      const value = await get(key, fallback);
      return typeof value === "string" ? value : fallback;
    },
    async setValue(key, value) {
      const { GM_setValue: set } = globals;
      if (typeof set !== "function") throw new GmUnavailableError("GM_setValue");
      // GM has no delete in the grants we use; an empty string is "not set" to every reader here.
      await set(key, value ?? "");
    },
    registerMenuCommand(name, onClick) {
      // The menu is a convenience: without it the Companion still works.
      const { GM_registerMenuCommand: register } = globals;
      return typeof register === "function" ? register(name, onClick) : undefined;
    },
    unregisterMenuCommand(id) {
      const { GM_unregisterMenuCommand: unregister } = globals;
      if (typeof unregister !== "function" || id === undefined) return false;
      unregister(id);
      return true;
    },
  };
}
