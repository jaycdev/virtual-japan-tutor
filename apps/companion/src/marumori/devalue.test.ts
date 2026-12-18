import { describe, expect, it } from "vitest";
import { children, elements, unflatten } from "./devalue.ts";

describe("unflatten", () => {
  it("rebuilds nested objects and arrays from their indices", () => {
    // { user: undefined, ids: ["a", "b"], deep: { n: 7 } }
    const packed = [{ user: -1, ids: 1, deep: 4 }, [2, 3], "a", "b", { n: 5 }, 7];
    expect(unflatten(packed, 0)).toEqual({ user: undefined, ids: ["a", "b"], deep: { n: 7 } });
  });

  it("reads a subtree on its own", () => {
    const packed = [{ ids: 1 }, [2, 3], "a", "b"];
    expect(unflatten(packed, 1)).toEqual(["a", "b"]);
    expect(unflatten(packed, 3)).toBe("b");
  });

  it("gives the same object to two references to one index, and survives a cycle", () => {
    const packed = [{ a: 1, b: 1, self: 0 }, { x: 2 }, 5];
    const root = unflatten(packed, 0) as { a: { x: number }; b: unknown; self: unknown };
    expect(root.a).toBe(root.b);
    expect(root.a).toEqual({ x: 5 });
    expect(root.self).toBe(root);
  });

  it("reads devalue's markers for the values JSON cannot carry", () => {
    const packed = [[-1, -3, -4, -5, -6, -2, 1], true];
    const list = unflatten(packed, 0) as unknown[];
    expect(list[0]).toBeUndefined();
    expect(list[1]).toBeNaN();
    expect(list[2]).toBe(Number.POSITIVE_INFINITY);
    expect(list[3]).toBe(Number.NEGATIVE_INFINITY);
    expect(Object.is(list[4], -0)).toBe(true);
    expect(list[5]).toBeUndefined();
    expect(list[6]).toBe(true);
  });

  it("leaves a typed value it has no use for as undefined, and does not fail", () => {
    const packed = [{ when: 1, set: 2, ok: 3 }, ["Date", "2026-01-01T00:00:00.000Z"], ["Set", 3], "fine"];
    expect(unflatten(packed, 0)).toEqual({ when: undefined, set: undefined, ok: "fine" });
  });

  it("treats a reference past the end of the array as nothing", () => {
    expect(unflatten([{ a: 9 }], 0)).toEqual({ a: undefined });
    expect(unflatten([], 0)).toBeUndefined();
    expect(unflatten(["x"], 5)).toBeUndefined();
  });

  it("will not let a packed key reach the prototype", () => {
    const packed = JSON.parse('[{"__proto__":1,"ok":2},{"polluted":true},"fine"]') as unknown[];
    const out = unflatten(packed, 0) as Record<string, unknown>;
    expect(out.ok).toBe("fine");
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("children and elements", () => {
  const packed = [{ id: 1, forms: 2, flag: true }, "1358280", [3, 4], "a", "b"];

  it("lists an object's references by name without following them", () => {
    expect(children(packed, 0)).toEqual({ id: 1, forms: 2 });
  });

  it("lists an array's references by position, and its elements in order", () => {
    expect(children(packed, 2)).toEqual({ "0": 3, "1": 4 });
    expect(elements(packed, 2)).toEqual([3, 4]);
  });

  it("is null for what is not a plain object or array", () => {
    expect(children(packed, 1)).toBeNull();
    expect(elements(packed, 1)).toBeNull();
    expect(children([["Set", 1], 5], 0)).toBeNull();
    expect(elements([["Set", 1], 5], 0)).toBeNull();
    expect(children(packed, 99)).toBeNull();
  });
});
