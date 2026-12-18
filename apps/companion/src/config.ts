// What the server writes into the script when it serves it. In the file as built, this is a
// placeholder; the server replaces it (apps/server/internal/companion) with its own origin,
// such as https://vjt.example.com:8443. That address is the only one the Companion ever sends
// the Device Token to (gmFetch.ts).

import { SERVER_ORIGIN_PLACEHOLDER } from "./header.ts";

export const SERVER_ORIGIN: string = SERVER_ORIGIN_PLACEHOLDER;

/**
 * Whether this copy was served by a server. A copy run straight from the build folder still
 * has its placeholder, and has no server to talk to. (The test is on "@@", not on the
 * placeholder itself, because the server's replacement would change the placeholder here too.)
 */
export function isServedByServer(origin: string): boolean {
  return !origin.startsWith("@@");
}
