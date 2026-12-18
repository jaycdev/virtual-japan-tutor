// Build-time only (vite.config.ts): the string table in @vjt/core holds every line of every
// app, about 140 kB, and the Companion says a few dozen. The build swaps the table for the
// entries whose keys appear as string literals in the Companion's own source. Nothing here
// goes into the userscript.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin } from "vite";

/** Every "area.name" string literal in the sources that is a key of the table. */
export function usedKeys(sources: Iterable<string>, table: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(/"([A-Za-z]+\.[A-Za-z0-9]+)"/g)) {
      const key = match[1];
      if (key !== undefined && Object.hasOwn(table, key)) keys.add(key);
    }
  }
  return [...keys].sort();
}

/** The table cut down to `keys`, in the table's own order. */
export function pickStrings<T extends Record<string, unknown>>(table: T, keys: Iterable<string>): Partial<T> {
  const wanted = new Set(keys);
  return Object.fromEntries(Object.entries(table).filter(([key]) => wanted.has(key))) as Partial<T>;
}

/** The Companion's own source files (tests and this build helper excluded). */
export function companionSources(srcDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name !== "test") walk(path);
      } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "stringSubset.ts") {
        files.push(path);
      }
    }
  };
  walk(srcDir);
  return files.map((file) => readFileSync(file, "utf8"));
}

const TABLE_MODULE = /[/\\]core[/\\]dist[/\\]i18n[/\\]strings\.js$/;

/** Replaces @vjt/core's string table with the subset the Companion's source uses, in production builds. */
export function stringSubsetPlugin(srcDir: string): Plugin {
  let replaced = false;
  return {
    name: "vjt-companion-string-subset",
    apply: "build",
    enforce: "pre",
    // A table that was not found (the package moved, the file was renamed) would quietly ship the
    // whole 140 kB table in a script the Learner reads before installing it: the build fails instead.
    buildEnd(error) {
      if (!error && !replaced) {
        this.error(`the string table (${TABLE_MODULE}) was not found in the build, so it could not be cut down; update TABLE_MODULE in stringSubset.ts`);
      }
    },
    async load(id) {
      if (!TABLE_MODULE.test(id)) return null;
      replaced = true;
      const { strings } = (await import(pathToFileURL(id).href)) as { strings: Record<string, unknown> };
      const subset = pickStrings(strings, usedKeys(companionSources(srcDir), strings));
      return `export const strings = ${JSON.stringify(subset)};\n`;
    },
  };
}
