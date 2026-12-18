import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Snapshot file the Android host makes (issue #151) over a faked
 * expo-file-system: a write that fails must not leave the file behind.
 */
const fakes = vi.hoisted(() => ({ files: new Set<string>(), failWrite: false }));

vi.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(...parts: Array<string | { uri: string }>) {
      this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/");
    }
    get exists() {
      return fakes.files.has(this.uri);
    }
    create() {
      fakes.files.add(this.uri);
    }
    async write() {
      if (fakes.failWrite) throw new Error("no space left on device");
    }
    delete() {
      fakes.files.delete(this.uri);
    }
  }
  return { File, Paths: { cache: { uri: "file:///cache" } } };
});

vi.mock("expo-audio", () => ({ createAudioPlayer: () => ({}) }));

import { fileSnapshotHost } from "./media.ts";

beforeEach(() => {
  fakes.files.clear();
  fakes.failWrite = false;
});

describe("fileSnapshotHost", () => {
  it("writes the Snapshot to a cache file and deletes it on release", async () => {
    const made = await fileSnapshotHost.create(new Uint8Array([1, 2, 3]).buffer);
    expect(made.url).toMatch(/^file:\/\/\/cache\/mined-snapshot-.*\.webp$/);
    expect(fakes.files.size).toBe(1);
    made.release();
    expect(fakes.files.size).toBe(0);
  });

  it("deletes the file it created when the write fails, and says the write failed", async () => {
    fakes.failWrite = true;
    await expect(fileSnapshotHost.create(new Uint8Array([1]).buffer)).rejects.toThrow("no space left");
    expect(fakes.files.size).toBe(0);
  });
});
