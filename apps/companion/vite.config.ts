import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { userscriptHeader } from "./src/header.ts";
import { stringSubsetPlugin } from "./src/stringSubset.ts";

// The Companion is one self-contained file: an IIFE with everything it needs inside,
// and the userscript metadata block (src/header.ts) in front. It makes no request for
// code. The server (apps/server/internal/companion) serves it with its own address
// written in place of the @@VJT_*@@ placeholders.
export default defineConfig({
  // The whole string table is ~140 kB; the build keeps the entries the Companion says.
  plugins: [stringSubsetPlugin(fileURLToPath(new URL("./src", import.meta.url)))],
  build: {
    target: "es2022",
    // Tampermonkey shows the script to the Learner before installing it, so it stays readable.
    minify: false,
    sourcemap: false,
    emptyOutDir: true,
    lib: {
      entry: "src/main.ts",
      formats: ["iife"],
      name: "VjtCompanion",
      fileName: () => "companion.user.js",
    },
    rolldownOptions: {
      output: { banner: userscriptHeader() },
    },
  },
  test: {
    environment: "jsdom",
    // The Companion runs on MaruMori's pages, so tests do too.
    environmentOptions: { jsdom: { url: "https://marumori.io/" } },
    include: ["src/**/*.test.ts"],
  },
});
