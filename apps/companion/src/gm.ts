// The userscript manager's own functions (Tampermonkey, Violentmonkey), behind one small
// interface, so everything else in the Companion runs the same against a fake in tests.
// The manager injects these as globals named in the @grant lines of src/header.ts.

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

export interface Gm {
  xmlHttpRequest(request: GmRequest): void;
  /** What the manager keeps for this script on this browser, or `fallback`. */
  getValue(key: string, fallback: string | null): Promise<string | null>;
  setValue(key: string, value: string | null): Promise<void>;
  /** Adds an entry to the manager's menu for this script. */
  registerMenuCommand(name: string, onClick: () => void): void;
}

/** The functions the manager injects, as they are named in @grant. */
interface GmGlobals {
  GM_xmlhttpRequest?: (request: GmRequest) => unknown;
  GM_getValue?: (key: string, fallback?: unknown) => unknown;
  GM_setValue?: (key: string, value: unknown) => unknown;
  GM_registerMenuCommand?: (name: string, onClick: () => void) => unknown;
}

/** Thrown when the script runs somewhere the manager's functions are not (pasted into a console, say). */
export class GmUnavailableError extends Error {
  constructor(name: string) {
    super(`${name} is not available: run this as a userscript`);
  }
}

/**
 * The manager's functions from `scope` (the page's global object in a userscript).
 * Each is looked up when it is used, so a missing grant fails where it is needed
 * rather than at start-up. Values are stored as strings or removed (null).
 */
export function gmFrom(scope: object): Gm {
  const g = scope as GmGlobals;
  return {
    xmlHttpRequest(request) {
      if (typeof g.GM_xmlhttpRequest !== "function") throw new GmUnavailableError("GM_xmlhttpRequest");
      g.GM_xmlhttpRequest(request);
    },
    async getValue(key, fallback) {
      if (typeof g.GM_getValue !== "function") throw new GmUnavailableError("GM_getValue");
      const value = await g.GM_getValue(key, fallback);
      return typeof value === "string" ? value : fallback;
    },
    async setValue(key, value) {
      if (typeof g.GM_setValue !== "function") throw new GmUnavailableError("GM_setValue");
      // GM has no delete in the grants we use; an empty string is "not set" to every reader here.
      await g.GM_setValue(key, value ?? "");
    },
    registerMenuCommand(name, onClick) {
      // The menu is a convenience: without it the Companion still works.
      if (typeof g.GM_registerMenuCommand === "function") g.GM_registerMenuCommand(name, onClick);
    },
  };
}
