// A `fetch` over GM_xmlhttpRequest, so the typed API client from @vjt/api-client works
// from inside MaruMori's page without any CORS rules on the server (ADR 0021): the
// userscript manager makes the call, not the page.
//
// It talks to one origin only, the server address written into the script, and refuses
// every other URL. That is what keeps the Device Token from being sent anywhere else.

import type { Gm } from "./gm.ts";

/** How long a call may take before it counts as unreachable. */
export const REQUEST_TIMEOUT_MS = 20_000;

/** The call was refused before it left: its address is not the server's. */
export class ForeignOriginError extends Error {
  constructor() {
    super("The Companion only calls its own server");
  }
}

/** Statuses a `Response` may not carry a body for. */
const NULL_BODY = new Set([204, 205, 304]);

function parseHeaders(raw: string | undefined): Headers {
  const headers = new Headers();
  for (const line of (raw ?? "").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    try {
      headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
    } catch {
      // A header line the browser will not take is not one the Companion reads.
    }
  }
  return headers;
}

/**
 * A fetch function for createApiClient. Like `fetch` it rejects (with a TypeError) when
 * the server cannot be reached, and resolves with any answer the server gives, whatever its status.
 */
export function createGmFetch(gm: Gm, serverOrigin: string): (request: Request) => Promise<Response> {
  return async (request) => {
    if (new URL(request.url).origin !== serverOrigin) throw new ForeignOriginError();

    const headers: Record<string, string> = {};
    request.headers.forEach((value, name) => {
      headers[name] = value;
    });
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const data = hasBody ? await request.text() : undefined;

    return new Promise<Response>((resolve, reject) => {
      const unreachable = () => reject(new TypeError("Cannot reach the server"));
      gm.xmlHttpRequest({
        method: request.method,
        url: request.url,
        headers,
        ...(data ? { data } : {}),
        responseType: "arraybuffer",
        timeout: REQUEST_TIMEOUT_MS,
        onload(response) {
          // Status 0 is an answer that never came, as the manager reports some failures.
          if (response.status < 200 || response.status > 599) {
            unreachable();
            return;
          }
          const body = NULL_BODY.has(response.status) ? null : (response.response ?? null);
          resolve(
            new Response(body, {
              status: response.status,
              statusText: response.statusText ?? "",
              headers: parseHeaders(response.responseHeaders),
            }),
          );
        },
        onerror: unreachable,
        ontimeout: unreachable,
        onabort: unreachable,
      });
    });
  };
}
