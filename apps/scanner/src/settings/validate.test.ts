import { describe, expect, it } from "vitest";

import {
  checkHotkey,
  checkHotkeys,
  checkServerUrl,
  displayHotkey,
  hotkeyFromKeyEvent,
  keyForCode,
  serverUrlProblem,
} from "./validate.ts";

describe("server address", () => {
  it("accepts http and https addresses and writes them canonically", () => {
    expect(checkServerUrl("http://192.168.1.20:8080")).toEqual({ ok: true, url: "http://192.168.1.20:8080" });
    expect(checkServerUrl("  HTTPS://Vjt.Example.com/  ")).toEqual({ ok: true, url: "https://vjt.example.com" });
    expect(checkServerUrl("http://host/sub/path/")).toEqual({ ok: true, url: "http://host/sub/path" });
    expect(checkServerUrl("http://localhost")).toEqual({ ok: true, url: "http://localhost" });
    expect(checkServerUrl("http://host:80/")).toEqual({ ok: true, url: "http://host" });
  });

  it("names what is wrong with an address", () => {
    const problem = (input: string) => {
      const check = checkServerUrl(input);
      return check.ok ? null : check.problem;
    };
    expect(problem("")).toBe("notHttp");
    expect(problem("192.168.1.20:8080")).toBe("notHttp");
    expect(problem("ftp://host")).toBe("notHttp");
    expect(problem("javascript:alert(1)")).toBe("notHttp");
    expect(problem("http://")).toBe("noHost");
    expect(problem("http://user:pw@host")).toBe("hasCredentials");
    expect(problem("http://host/?a=1")).toBe("hasQueryOrFragment");
    expect(problem("http://host/#x")).toBe("hasQueryOrFragment");
    expect(problem("http://host?")).toBe("hasQueryOrFragment");
  });

  it("calls an empty field empty, not malformed", () => {
    expect(serverUrlProblem("")).toBe("empty");
    expect(serverUrlProblem("   ")).toBe("empty");
    expect(serverUrlProblem("nope")).toBe("notHttp");
    expect(serverUrlProblem("http://host")).toBeNull();
  });
});

describe("hotkeys", () => {
  it("accepts a modifier and a key", () => {
    expect(checkHotkey("Ctrl+Alt+S")).toBeNull();
    expect(checkHotkey("Alt+F5")).toBeNull();
    expect(checkHotkey("Ctrl+Shift+Super+PageUp")).toBeNull();
    expect(checkHotkey("Super+ArrowLeft")).toBeNull();
  });

  it("refuses a hotkey without Ctrl, Alt or Win", () => {
    expect(checkHotkey("S")).toBe("needsModifier");
    expect(checkHotkey("Shift+S")).toBe("needsModifier");
    expect(checkHotkey("F5")).toBe("needsModifier");
  });

  it("refuses empty, unknown and repeated parts", () => {
    expect(checkHotkey("")).toBe("empty");
    expect(checkHotkey("  ")).toBe("empty");
    expect(checkHotkey("Ctrl+")).toBe("unknownKey");
    expect(checkHotkey("Ctrl+Banana")).toBe("unknownKey");
    expect(checkHotkey("Ctrl+Escape")).toBe("unknownKey");
    expect(checkHotkey("Ctrl+F25")).toBe("unknownKey");
    expect(checkHotkey("Hyper+S")).toBe("unknownKey");
    expect(checkHotkey("Ctrl+Ctrl+S")).toBe("repeatedModifier");
  });

  it("reads the key from KeyboardEvent.code, so the layout does not matter", () => {
    expect(keyForCode("KeyS")).toBe("S");
    expect(keyForCode("Digit7")).toBe("7");
    expect(keyForCode("F12")).toBe("F12");
    expect(keyForCode("F24")).toBe("F24");
    expect(keyForCode("F25")).toBeNull();
    expect(keyForCode("Space")).toBe("Space");
    expect(keyForCode("ArrowUp")).toBe("ArrowUp");
    expect(keyForCode("ControlLeft")).toBeNull();
    expect(keyForCode("Escape")).toBeNull();
    expect(keyForCode("Numpad1")).toBeNull();
    expect(keyForCode("constructor")).toBeNull();
  });

  it("records a key press as the canonical hotkey, modifiers in order", () => {
    const press = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) =>
      hotkeyFromKeyEvent({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
    expect(press("KeyS", { ctrlKey: true, altKey: true })).toBe("Ctrl+Alt+S");
    expect(press("F5", { metaKey: true, shiftKey: true, altKey: true })).toBe("Alt+Shift+Super+F5");
    expect(press("KeyD")).toBe("D");
  });

  it("waits while only modifiers are held", () => {
    expect(
      hotkeyFromKeyEvent({ code: "ControlLeft", ctrlKey: true, altKey: false, shiftKey: false, metaKey: false }),
    ).toBeNull();
    expect(
      hotkeyFromKeyEvent({ code: "MetaLeft", ctrlKey: false, altKey: false, shiftKey: false, metaKey: true }),
    ).toBeNull();
  });

  it("calls the Windows key Win when showing a hotkey", () => {
    expect(displayHotkey("Ctrl+Super+S")).toBe("Ctrl+Win+S");
    expect(displayHotkey("Ctrl+Alt+S")).toBe("Ctrl+Alt+S");
  });

  it("checks the two hotkeys together", () => {
    expect(checkHotkeys("Ctrl+Alt+S", "Ctrl+Alt+D")).toEqual([]);
    expect(checkHotkeys("Ctrl+Alt+S", "Ctrl+Alt+S")).toEqual([{ field: "sameHotkeys" }]);
    expect(checkHotkeys("S", "Ctrl+Banana")).toEqual([
      { field: "selectHotkey", reason: "needsModifier" },
      { field: "repeatHotkey", reason: "unknownKey" },
    ]);
  });
});
