// The server's origin, as the Companion compares and trusts it.
//
// The server writes its origin into the script (apps/server/internal/companion), and the
// Companion only ever sends the Device Token to that origin. The two sides must agree on how
// an origin is written, so the Companion compares what a browser would write for both (what
// `new URL(...).origin` gives: no default port, lower-case host, shortest IPv6) and does not
// rely on the server having done it. The Device Token is also only sent over a connection a
// passer-by cannot read: https, or a plain-http address that never leaves the Learner's own
// network.

/** The origin of an address as a browser writes it, or null when it is not an http(s) address. */
export function normalizeOrigin(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
}

/** Whether two addresses have the same origin. An address that is not one never matches. */
export function sameOrigin(a: string, b: string): boolean {
  const first = normalizeOrigin(a);
  return first !== null && first === normalizeOrigin(b);
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Whether plain http to this host stays on the Learner's own machine or network: localhost,
 * 127.0.0.0/8, ::1, a private IPv4 range (10/8, 172.16/12, 192.168/16) or a .local name.
 */
function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "[::1]") return true;
  const match = IPV4.exec(host);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * What is wrong with sending the Device Token to this origin: "invalid" when it is not an
 * origin at all (a copy of the script that was never served), "insecure" when it is plain http
 * to somewhere beyond the Learner's own network, or null when it is fine.
 */
export function serverOriginProblem(origin: string): "invalid" | "insecure" | null {
  const normal = normalizeOrigin(origin);
  if (normal === null) return "invalid";
  const url = new URL(normal);
  if (url.protocol === "https:") return null;
  return isLocalHost(url.hostname) ? null : "insecure";
}
