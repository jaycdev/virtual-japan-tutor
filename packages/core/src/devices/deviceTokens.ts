// What the Connected devices section says about a Device Token (issue #151,
// ADR 0021), shared by web and Android: the words for its scopes, its dates,
// and which scopes each kind of device is given. The server owns the rules;
// this is only how they read to the Learner.

import type { DeviceTokenScope } from "@vjt/api-client";
import type { InterfaceLanguage } from "../i18n/language.ts";
import type { StringKey } from "../i18n/strings.ts";
import { formatInstantRuby } from "../learnerTime.ts";
import type { RubyText } from "../i18n/ruby.ts";

/** What "Add Scanner" asks for: it reads text and saves Mined Sentences, and reads them back. */
export const SCANNER_SCOPES: readonly DeviceTokenScope[] = ["mining:write", "mining:read"];

/** What "Install Companion" asks for: it reads Mined Sentences on MaruMori's pages and deletes one when asked. */
export const COMPANION_SCOPES: readonly DeviceTokenScope[] = ["mining:read", "mining:delete"];

/** Where the server serves the MaruMori Companion's userscript, on its own origin. */
export const COMPANION_SCRIPT_PATH = "/companion.user.js";

/**
 * The address of the Companion's userscript on the server this page came from, with the page's
 * own origin as a hint (`?origin=`). Behind a TLS-terminating proxy the server may see plain http
 * and write an http origin into the script, which the Companion refuses; the hint lets it write
 * the https origin the Learner is actually using. The server takes it only to raise http to
 * https for the same host and port, and the script's update URLs carry it too.
 * `pageOrigin` is `window.location.origin`.
 */
export function companionScriptUrl(pageOrigin: string): string {
  return `${pageOrigin}${COMPANION_SCRIPT_PATH}?origin=${encodeURIComponent(pageOrigin)}`;
}

/**
 * The header the server answers /companion.user.js with: the origin it writes into the script.
 * Normally the https origin of the page that asked (see companionScriptUrl). Only a server that
 * cannot honour the hint (an older one, or a proxy that changes the Host and does not pass it on,
 * with TRUST_PROXY_HEADERS off) still writes an http origin, which the Companion refuses to send
 * the Device Token to.
 */
export const COMPANION_ORIGIN_HEADER = "X-VJT-Companion-Origin";

/**
 * Whether the script the server would serve to a page opened over `pageProtocol` (as in
 * `window.location.protocol`) has an http origin written in even after the hint of
 * companionScriptUrl, which the Companion will not send the Device Token to. `served` is the
 * header's value from a request that carried the hint, or null when it could not be read. A page
 * that is not https itself has nothing to raise and is left to the Companion's own panel.
 */
export function companionWouldBeInsecure(pageProtocol: string, served: string | null): boolean {
  if (pageProtocol !== "https:" || !served) return false;
  try {
    return new URL(served).protocol === "http:";
  } catch {
    return false;
  }
}

/** Whether a token is a Companion's (it can delete) rather than a Scanner's: the two kinds never share scopes. */
export function isCompanionToken(scopes: readonly string[]): boolean {
  return scopes.includes("mining:delete") && !scopes.includes("mining:write");
}

/** The server's limit on a device's name. */
export const DEVICE_NAME_MAX_LENGTH = 60;

/** The table entry that says what a scope lets a device do, in plain words. */
const SCOPE_KEYS: Record<DeviceTokenScope, StringKey> = {
  "mining:read": "devices.scopeRead",
  "mining:write": "devices.scopeWrite",
  "mining:delete": "devices.scopeDelete",
};

/**
 * The table keys for what a token can do, in the order the token lists its
 * scopes. A scope this client has never heard of (a newer server) is left out
 * rather than shown raw.
 */
export function deviceAbilityKeys(scopes: readonly string[]): StringKey[] {
  const known = SCOPE_KEYS as Record<string, StringKey | undefined>;
  return scopes.flatMap((scope) => {
    const key = Object.hasOwn(known, scope) ? known[scope] : undefined;
    return key === undefined ? [] : [key];
  });
}

/** Whether a typed name is one the server will take (1 to 60 characters once trimmed). */
export function isValidDeviceName(name: string): boolean {
  const length = Array.from(name.trim()).length;
  return length >= 1 && length <= DEVICE_NAME_MAX_LENGTH;
}

/**
 * When a device was made or last used, in the Interface Language like the other
 * settings screens' instants: "November 1, 08:00", "11月1日 08:00", and with
 * furigana for 月 and the day. In the device's timezone, as the MaruMori section does.
 */
export function deviceDate(iso: string, language: InterfaceLanguage): RubyText {
  return formatInstantRuby(iso, undefined, language);
}
