/**
 * Getting a picture the Learner chose into a Snapshot the server accepts (ADR
 * 0019, issue #151). The server checks a Snapshot by its bytes and never
 * re-encodes it: it must be a WebP, at most 1280 pixels wide and 1 MB. So the
 * browser does the work, with the canvas: draw the picture at most 1280 pixels
 * wide, encode it as WebP, and if that is over the limit lower the quality, and
 * after that the size, until it fits. A picture that cannot be made to fit, or
 * a browser that cannot encode WebP, is refused with a reason the page words.
 */

export const SNAPSHOT_MAX_WIDTH = 1280;
/** The server's limit: 1 MB. */
export const SNAPSHOT_MAX_BYTES = 1 << 20;

/** WebP qualities to try at each size, best first. */
const QUALITIES = [0.9, 0.8, 0.65, 0.5, 0.35];
/** Fractions of the first size to fall back to when no quality fits. */
const SCALES = [1, 0.75, 0.5];

export type SnapshotFailure = "unreadable" | "unsupported" | "too_large";

export class SnapshotError extends Error {
  constructor(readonly reason: SnapshotFailure) {
    super(`The picture could not be made into a Snapshot: ${reason}`);
  }
}

/** The picture as a WebP Snapshot, or a `SnapshotError` saying why it cannot be one. */
export async function snapshotFromPicture(picture: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(picture);
  } catch {
    throw new SnapshotError("unreadable");
  }
  try {
    const width = Math.min(bitmap.width, SNAPSHOT_MAX_WIDTH);
    const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new SnapshotError("unsupported");
    for (const scale of SCALES) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of QUALITIES) {
        const encoded = await encode(canvas, quality);
        // A browser that cannot encode WebP answers with a PNG (or nothing).
        if (encoded === null || encoded.type !== "image/webp") throw new SnapshotError("unsupported");
        if (encoded.size <= SNAPSHOT_MAX_BYTES) return encoded;
      }
    }
    throw new SnapshotError("too_large");
  } finally {
    bitmap.close();
  }
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/webp", quality));
}
