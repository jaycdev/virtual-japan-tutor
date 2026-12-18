// One call to the server over GM_xmlhttpRequest, so it works from inside MaruMori's page
// without any CORS rules on the server (ADR 0021): the userscript manager makes the call, not
// the page. It takes and gives plain objects (a headers record, bytes), not Request, Response
// or Headers: those can be replaced or patched by the page's own scripts, and the Device Token
// travels in these headers.
//
// It talks to one origin only, the server address written into the script, and refuses every
// other URL. That is what keeps the Device Token from being sent anywhere else.

import type { Gm } from "./gm.ts";
import { sameOrigin } from "./origin.ts";

/** How long a call may take before it counts as unreachable. */
export const REQUEST_TIMEOUT_MS = 20_000;

/** The call was refused before it left: its address is not the server's. */
export class ForeignOriginError extends Error {
  constructor() {
    super("The Companion only calls its own server");
  }
}

/** The server could not be reached (no answer, a timeout, or an answer the manager reports as status 0). */
export class UnreachableError extends Error {
  constructor() {
    super("Cannot reach the server");
  }
}

export interface ServerRequest {
  method: "GET" | "DELETE";
  url: string;
  headers: Record<string, string>;
}

export interface ServerAnswer {
  status: number;
  /** Header names in lower case. */
  headers: Record<string, string>;
  bytes: ArrayBuffer;
}

function parseHeaders(raw: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of (raw ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name !== "") headers[name] = line.slice(colon + 1).trim();
  }
  return headers;
}

/**
 * A function that makes calls to `serverOrigin`. It rejects with ForeignOriginError for any
 * other origin (before anything is sent), with UnreachableError when the server cannot be
 * reached, and resolves with any answer the server gives, whatever its status. A missing
 * manager function rejects with GmUnavailableError.
 */
export function createServerCall(gm: Gm, serverOrigin: string): (request: ServerRequest) => Promise<ServerAnswer> {
  return (request) =>
    new Promise<ServerAnswer>((resolve, reject) => {
      if (!sameOrigin(request.url, serverOrigin)) {
        reject(new ForeignOriginError());
        return;
      }
      const unreachable = () => reject(new UnreachableError());
      try {
        gm.xmlHttpRequest({
          method: request.method,
          url: request.url,
          headers: request.headers,
          responseType: "arraybuffer",
          timeout: REQUEST_TIMEOUT_MS,
          onload(response) {
            // Status 0 is an answer that never came, as the manager reports some failures.
            if (response.status < 200 || response.status > 599) {
              unreachable();
              return;
            }
            resolve({
              status: response.status,
              headers: parseHeaders(response.responseHeaders),
              bytes: response.response ?? new ArrayBuffer(0),
            });
          },
          onerror: unreachable,
          ontimeout: unreachable,
          onabort: unreachable,
        });
      } catch (error) {
        reject(error);
      }
    });
}
