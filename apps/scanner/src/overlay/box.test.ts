import { describe, expect, it } from "vitest";

import { boxFromDrag, isUsableBox, MIN_BOX_CSS } from "./box.ts";

const VIEWPORT = { width: 1280, height: 720 };

describe("boxFromDrag", () => {
  it("draws down and to the right", () => {
    expect(boxFromDrag({ x: 100, y: 50 }, { x: 300, y: 130 }, VIEWPORT)).toEqual({ x: 100, y: 50, width: 200, height: 80 });
  });

  it("draws up and to the left to the same box", () => {
    expect(boxFromDrag({ x: 300, y: 130 }, { x: 100, y: 50 }, VIEWPORT)).toEqual({ x: 100, y: 50, width: 200, height: 80 });
  });

  it("draws the other two diagonals", () => {
    expect(boxFromDrag({ x: 300, y: 50 }, { x: 100, y: 130 }, VIEWPORT)).toEqual({ x: 100, y: 50, width: 200, height: 80 });
    expect(boxFromDrag({ x: 100, y: 130 }, { x: 300, y: 50 }, VIEWPORT)).toEqual({ x: 100, y: 50, width: 200, height: 80 });
  });

  it("stops at the edges of the overlay", () => {
    expect(boxFromDrag({ x: 1200, y: 650 }, { x: 5000, y: 9000 }, VIEWPORT)).toEqual({ x: 1200, y: 650, width: 80, height: 70 });
    expect(boxFromDrag({ x: 40, y: 30 }, { x: -50, y: -9 }, VIEWPORT)).toEqual({ x: 0, y: 0, width: 40, height: 30 });
  });

  it("is empty before the pointer moves", () => {
    expect(boxFromDrag({ x: 10, y: 10 }, { x: 10, y: 10 }, VIEWPORT)).toEqual({ x: 10, y: 10, width: 0, height: 0 });
  });
});

describe("isUsableBox", () => {
  it("tells a drag from a click", () => {
    expect(isUsableBox({ x: 0, y: 0, width: 0, height: 0 })).toBe(false);
    expect(isUsableBox({ x: 0, y: 0, width: MIN_BOX_CSS - 1, height: 100 })).toBe(false);
    expect(isUsableBox({ x: 0, y: 0, width: 100, height: MIN_BOX_CSS - 1 })).toBe(false);
    expect(isUsableBox({ x: 0, y: 0, width: MIN_BOX_CSS, height: MIN_BOX_CSS })).toBe(true);
  });
});
