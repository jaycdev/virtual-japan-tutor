// The arithmetic of dragging a box on the overlay, in CSS pixels from its top-left corner.
// Rust turns the box into screen pixels (src-tauri/src/geometry.rs); this only keeps the drag
// inside the overlay and tells a drag from a stray click.

import type { CssBox, CssSize } from "../ipc/types.ts";

export interface Point {
  x: number;
  y: number;
}

/** A drag smaller than this, either way, is a click, not a box. */
export const MIN_BOX_CSS = 6;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** The box between where the drag started and where it is now, whichever way it goes. */
export function boxFromDrag(start: Point, current: Point, viewport: CssSize): CssBox {
  const x1 = clamp(start.x, 0, viewport.width);
  const y1 = clamp(start.y, 0, viewport.height);
  const x2 = clamp(current.x, 0, viewport.width);
  const y2 = clamp(current.y, 0, viewport.height);
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function isUsableBox(box: CssBox): boolean {
  return box.width >= MIN_BOX_CSS && box.height >= MIN_BOX_CSS;
}
