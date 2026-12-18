// What the Connected devices section says about a Device Token (issue #151,
// ADR 0021), shared by web and Android: the words for its scopes, its dates,
// and which scopes each kind of device is given. The server owns the rules;
// this is only how they read to the Learner.

import type { DeviceTokenScope } from "@vjt/api-client";
import type { StringKey } from "../i18n/strings.ts";

/** What "Add Scanner" asks for: it reads text and saves Mined Sentences, and reads them back. */
export const SCANNER_SCOPES: readonly DeviceTokenScope[] = ["mining:write", "mining:read"];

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

const DATE = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * A device's date as 2026-11-01: digits only, so it reads the same in every
 * Interface Language and needs no furigana.
 */
export function deviceDate(iso: string): string {
  return DATE.format(new Date(iso));
}
