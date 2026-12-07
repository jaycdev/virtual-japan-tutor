// expo-file-system binds to the native module host. Under jsdom, files live in
// an in-memory map keyed by uri; tests that care vi.mock this module.
const files = new Map<string, ArrayBuffer>();

export const Paths = { cache: { uri: "file:///cache/" } };

export class File {
  readonly uri: string;
  constructor(...parts: Array<string | { uri: string }>) {
    this.uri = parts.map((p) => (typeof p === "string" ? p : p.uri)).join("/").replace(/([^:])\/\/+/g, "$1/");
  }
  get exists() {
    return files.has(this.uri);
  }
  create(_options?: { overwrite?: boolean; intermediates?: boolean }) {
    files.set(this.uri, new ArrayBuffer(0));
  }
  async write(content: ArrayBuffer | Uint8Array | string) {
    files.set(this.uri, content as ArrayBuffer);
  }
  delete() {
    files.delete(this.uri);
  }
}
