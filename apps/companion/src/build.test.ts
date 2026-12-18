// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Rollup } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The userscript as built: what the manager runs is the output, not the source, so the things
// that must survive the bundler are checked in it.

describe("the built userscript", () => {
  let code = "";
  const outDir = mkdtempSync(join(tmpdir(), "vjt-companion-build-"));

  beforeAll(async () => {
    const result = (await build({
      configFile: join(import.meta.dirname, "..", "vite.config.ts"),
      logLevel: "silent",
      build: { outDir, write: false },
    })) as Rollup.RollupOutput | Rollup.RollupOutput[];
    const outputs = Array.isArray(result) ? result.flatMap((r) => r.output) : result.output;
    const chunk = outputs.find((o): o is Rollup.OutputChunk => o.type === "chunk");
    code = chunk?.code ?? "";
  }, 60_000);
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  it("opens with the metadata block the manager reads", () => {
    expect(code.startsWith("// ==UserScript==")).toBe(true);
    expect(code).toContain("// @sandbox     DOM");
  });

  it("reaches each manager function by its own name, which the bundler must neither rename nor drop", () => {
    for (const name of ["GM_xmlhttpRequest", "GM_getValue", "GM_setValue", "GM_registerMenuCommand", "GM_unregisterMenuCommand"]) {
      expect(code, name).toContain(`typeof ${name} !== "undefined" ? ${name} : void 0`);
      expect(code, `${name} is granted`).toContain(`// @grant       ${name}`);
    }
    expect(code).not.toMatch(/globalThis\.GM_|window\.GM_|unsafeWindow/);
  });

  it("asks for the token in its own dialog, and builds its headers without the page's Headers or Request", () => {
    expect(code).not.toMatch(/\bprompt\(/);
    expect(code).not.toMatch(/new (Headers|Request)\(/);
  });

  it("carries only the lines it says, not the whole string table", () => {
    expect(code.length).toBeLessThan(120_000);
    expect(code).not.toContain("nav.mining");
  });
});
