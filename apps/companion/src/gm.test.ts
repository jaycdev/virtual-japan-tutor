import { describe, expect, it, vi } from "vitest";
import { GmUnavailableError, gmFrom } from "./gm.ts";
import { pageGmGlobals } from "./gmGlobals.ts";

describe("the manager's functions", () => {
  it("are used as given, and values come back as strings", async () => {
    const store = new Map<string, unknown>([["a", "x"], ["n", 5]]);
    const gm = gmFrom({
      GM_getValue: (key, fallback) => store.get(key) ?? fallback,
      GM_setValue: (key, value) => void store.set(key, value),
    });
    expect(await gm.getValue("a", null)).toBe("x");
    expect(await gm.getValue("n", "fallback")).toBe("fallback");
    await gm.setValue("b", "y");
    await gm.setValue("c", null);
    expect(store.get("b")).toBe("y");
    expect(store.get("c")).toBe("");
  });

  it("fail with a clear error where a missing one is used, not before", async () => {
    const gm = gmFrom({});
    expect(() => gm.xmlHttpRequest({} as never)).toThrow(GmUnavailableError);
    await expect(gm.getValue("a", null)).rejects.toThrow(GmUnavailableError);
    await expect(gm.setValue("a", "b")).rejects.toThrow(/GM_setValue/);
    expect(gm.registerMenuCommand("x", () => undefined)).toBeUndefined();
    expect(gm.unregisterMenuCommand(1)).toBe(false);
  });

  it("register and unregister menu commands by the id the manager gave", () => {
    const register = vi.fn(() => 7);
    const unregister = vi.fn();
    const gm = gmFrom({ GM_registerMenuCommand: register, GM_unregisterMenuCommand: unregister });
    const id = gm.registerMenuCommand("x", () => undefined);
    expect(id).toBe(7);
    expect(gm.unregisterMenuCommand(id)).toBe(true);
    expect(unregister).toHaveBeenCalledWith(7);
  });
});

describe("finding the manager's functions by name", () => {
  it("reads them as free identifiers, and reads a missing one as undefined", () => {
    const scope = globalThis as Record<string, unknown>;
    expect(pageGmGlobals().GM_getValue).toBeUndefined();
    const get = () => "v";
    scope.GM_getValue = get;
    try {
      expect(pageGmGlobals().GM_getValue).toBe(get);
      expect(pageGmGlobals().GM_setValue).toBeUndefined();
    } finally {
      delete scope.GM_getValue;
    }
  });
});
