// The userscript metadata block that opens the built file (read by Tampermonkey and
// Violentmonkey). The three @@VJT_*@@ words are placeholders: the server writes its own
// address and version in when it serves the script (apps/server/internal/companion), so
// one build fits every server. Nothing else here is specific to a Learner, and no token
// is ever written in.

/** The server's address with its scheme, as in https://vjt.example.com:8443 (no trailing slash). */
export const SERVER_ORIGIN_PLACEHOLDER = "@@VJT_SERVER_ORIGIN@@";
/** The server's host name alone, for the @connect line. */
export const SERVER_HOST_PLACEHOLDER = "@@VJT_SERVER_HOST@@";
/** The server's version, which Tampermonkey compares to decide whether there is an update. */
export const VERSION_PLACEHOLDER = "@@VJT_VERSION@@";

/** The metadata block, ready to go in front of the bundle. */
export function userscriptHeader(): string {
  const lines: [string, string][] = [
    ["@name", "Virtual Japan Tutor – MaruMori Companion"],
    ["@namespace", "https://github.com/jaycdev/virtual-japan-tutor"],
    ["@version", VERSION_PLACEHOLDER],
    ["@description", "Shows the Mined Sentences you saved for a word on MaruMori’s pages for that word."],
    ["@match", "https://marumori.io/*"],
    ["@grant", "GM_xmlhttpRequest"],
    ["@grant", "GM_getValue"],
    ["@grant", "GM_setValue"],
    ["@grant", "GM_registerMenuCommand"],
    ["@grant", "GM_unregisterMenuCommand"],
    ["@connect", SERVER_HOST_PLACEHOLDER],
    ["@updateURL", `${SERVER_ORIGIN_PLACEHOLDER}/companion.user.js`],
    ["@downloadURL", `${SERVER_ORIGIN_PLACEHOLDER}/companion.user.js`],
    ["@run-at", "document-idle"],
    // Run in the manager's own world, so that MaruMori's scripts cannot replace what the Companion
    // calls (fetch, prompt, EventTarget) or read the Device Token as it is typed.
    ["@sandbox", "DOM"],
    ["@noframes", ""],
  ];
  const width = Math.max(...lines.map(([key]) => key.length)) + 1;
  const body = lines.map(([key, value]) => `// ${key.padEnd(width)}${value}`.trimEnd());
  return ["// ==UserScript==", ...body, "// ==/UserScript=="].join("\n") + "\n";
}
