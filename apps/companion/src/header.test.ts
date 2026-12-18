import { describe, expect, it } from "vitest";
import { SERVER_HOST_PLACEHOLDER, SERVER_ORIGIN_PLACEHOLDER, userscriptHeader, VERSION_PLACEHOLDER } from "./header.ts";

describe("the userscript metadata block", () => {
  const header = userscriptHeader();
  const lines = header.trimEnd().split("\n");

  it("opens and closes the block the managers look for", () => {
    expect(lines[0]).toBe("// ==UserScript==");
    expect(lines.at(-1)).toBe("// ==/UserScript==");
    expect(header.endsWith("\n")).toBe(true);
  });

  const tags = (name: string) =>
    lines.flatMap((line) => {
      const match = new RegExp(String.raw`^// ${name}\s+(.*)$`).exec(line);
      return match ? [match[1]] : [];
    });

  it("names the script, and says which pages it runs on", () => {
    expect(tags("@name")).toEqual(["Virtual Japan Tutor – MaruMori Companion"]);
    expect(tags("@namespace")).toHaveLength(1);
    expect(tags("@match")).toEqual(["https://marumori.io/*"]);
    expect(tags("@run-at")).toEqual(["document-idle"]);
    expect(lines).toContain("// @noframes");
  });

  it("asks for the five manager functions the Companion uses, and nothing else", () => {
    expect(tags("@grant").sort()).toEqual(["GM_getValue", "GM_registerMenuCommand", "GM_setValue", "GM_unregisterMenuCommand", "GM_xmlhttpRequest"]);
  });

  it("asks the manager to keep the script out of the page's own JavaScript world", () => {
    expect(tags("@sandbox")).toEqual(["DOM"]);
  });

  it("leaves the server's address, host and version for the server to write in", () => {
    expect(tags("@version")).toEqual([VERSION_PLACEHOLDER]);
    expect(tags("@connect")).toEqual([SERVER_HOST_PLACEHOLDER]);
    expect(tags("@updateURL")).toEqual([`${SERVER_ORIGIN_PLACEHOLDER}/companion.user.js`]);
    expect(tags("@downloadURL")).toEqual([`${SERVER_ORIGIN_PLACEHOLDER}/companion.user.js`]);
  });

  it("allows no host to be connected to but the server's, and carries no token", () => {
    expect(tags("@connect")).toHaveLength(1);
    expect(header).not.toMatch(/token|bearer|authorization/i);
  });
});
