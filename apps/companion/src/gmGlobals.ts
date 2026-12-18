// Finding the manager's functions by name.
//
// Tampermonkey and Violentmonkey provide GM_* to the script as free identifiers in the script's
// own scope; they are not always properties of `globalThis`. So each is looked up by its name,
// as `typeof GM_x !== "undefined" ? GM_x : undefined`, which is safe when it is missing. The
// build keeps these names as written (it does not minify, and an identifier the bundle does not
// declare is left alone); gmGlobals.test.ts checks the built script.

import type { GmGlobals } from "./gm.ts";

declare const GM_xmlhttpRequest: GmGlobals["GM_xmlhttpRequest"];
declare const GM_getValue: GmGlobals["GM_getValue"];
declare const GM_setValue: GmGlobals["GM_setValue"];
declare const GM_registerMenuCommand: GmGlobals["GM_registerMenuCommand"];
declare const GM_unregisterMenuCommand: GmGlobals["GM_unregisterMenuCommand"];

/** The manager's functions as this script was granted them. */
export function pageGmGlobals(): GmGlobals {
  return {
    GM_xmlhttpRequest: typeof GM_xmlhttpRequest !== "undefined" ? GM_xmlhttpRequest : undefined,
    GM_getValue: typeof GM_getValue !== "undefined" ? GM_getValue : undefined,
    GM_setValue: typeof GM_setValue !== "undefined" ? GM_setValue : undefined,
    GM_registerMenuCommand: typeof GM_registerMenuCommand !== "undefined" ? GM_registerMenuCommand : undefined,
    GM_unregisterMenuCommand: typeof GM_unregisterMenuCommand !== "undefined" ? GM_unregisterMenuCommand : undefined,
  };
}
