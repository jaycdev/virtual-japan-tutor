// The picture-to-Snapshot conversion (issue #151): the browser's decoder and
// canvas are stand-ins that record what they were asked for, so the test can say
// how wide the picture was drawn, what quality it was encoded at, and when the
// conversion gave up. jsdom has neither a decoder nor a canvas.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SNAPSHOT_MAX_BYTES, SNAPSHOT_MAX_WIDTH, SnapshotError, snapshotFromPicture } from "./snapshotImage.ts";

interface Drawn {
  width: number;
  height: number;
}

let drawn: Drawn[];
let encoded: Array<{ type: string; quality: number | undefined }>;
let closed: number;

/**
 * Installs the stand-ins. `bytesFor` says how large the WebP is for a canvas
 * width and quality, `type` is what the canvas hands back (a browser that
 * cannot encode WebP answers a PNG), and `bitmap` is the decoded picture.
 */
function installBrowser(opts: {
  bitmap?: { width: number; height: number } | "unreadable";
  bytesFor?: (width: number, quality: number) => number;
  type?: string;
  noContext?: boolean;
}) {
  const bitmap = opts.bitmap ?? { width: 800, height: 400 };
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => {
      if (bitmap === "unreadable") throw new DOMException("not an image", "InvalidStateError");
      return { ...bitmap, close: () => (closed += 1) };
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    if (opts.noContext) return null;
    return {
      drawImage: (_bitmap: unknown, _x: number, _y: number, width: number, height: number) => {
        drawn.push({ width, height });
      },
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
    quality?: number,
  ) {
    encoded.push({ type: type ?? "", quality });
    const size = (opts.bytesFor ?? (() => 1000))(this.width, quality ?? 1);
    callback(new Blob([new Uint8Array(size)], { type: opts.type ?? type }));
  } as never);
}

beforeEach(() => {
  drawn = [];
  encoded = [];
  closed = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const picture = () => new File(["x"], "scene.png", { type: "image/png" });

describe("snapshotFromPicture", () => {
  it("keeps a small picture at its size and encodes it as WebP", async () => {
    installBrowser({ bitmap: { width: 800, height: 400 } });
    const blob = await snapshotFromPicture(picture());
    expect(blob.type).toBe("image/webp");
    expect(drawn).toEqual([{ width: 800, height: 400 }]);
    expect(encoded).toEqual([{ type: "image/webp", quality: 0.9 }]);
    expect(closed).toBe(1);
  });

  it("shrinks a wide picture to 1280 pixels, keeping its proportions", async () => {
    installBrowser({ bitmap: { width: 2560, height: 1440 } });
    await snapshotFromPicture(picture());
    expect(SNAPSHOT_MAX_WIDTH).toBe(1280);
    expect(drawn[0]).toEqual({ width: 1280, height: 720 });
  });

  it("lowers the quality until the WebP is under 1 MB", async () => {
    // Over the limit at 0.9 and 0.8, under it at 0.65.
    installBrowser({ bytesFor: (_w, quality) => (quality > 0.7 ? SNAPSHOT_MAX_BYTES + 1 : SNAPSHOT_MAX_BYTES) });
    const blob = await snapshotFromPicture(picture());
    expect(blob.size).toBe(SNAPSHOT_MAX_BYTES);
    expect(encoded.map((e) => e.quality)).toEqual([0.9, 0.8, 0.65]);
    // Still the one size: only the quality came down.
    expect(drawn).toHaveLength(1);
  });

  it("makes the picture smaller once no quality fits, and gives up when nothing does", async () => {
    installBrowser({ bitmap: { width: 1000, height: 500 }, bytesFor: (width) => (width <= 500 ? 900_000 : SNAPSHOT_MAX_BYTES + 1) });
    const blob = await snapshotFromPicture(picture());
    expect(blob.size).toBe(900_000);
    expect(drawn.map((d) => d.width)).toEqual([1000, 750, 500]);

    drawn = [];
    vi.restoreAllMocks();
    installBrowser({ bytesFor: () => SNAPSHOT_MAX_BYTES + 1 });
    await expect(snapshotFromPicture(picture())).rejects.toMatchObject({ reason: "too_large" });
    expect(closed).toBeGreaterThan(0);
  });

  it("refuses a picture the browser cannot read", async () => {
    installBrowser({ bitmap: "unreadable" });
    await expect(snapshotFromPicture(picture())).rejects.toEqual(new SnapshotError("unreadable"));
  });

  it("refuses when the browser cannot encode WebP (it answers a PNG) or has no canvas", async () => {
    installBrowser({ type: "image/png" });
    await expect(snapshotFromPicture(picture())).rejects.toMatchObject({ reason: "unsupported" });
    expect(closed).toBe(1);

    vi.restoreAllMocks();
    installBrowser({ noContext: true });
    await expect(snapshotFromPicture(picture())).rejects.toMatchObject({ reason: "unsupported" });
  });
});
