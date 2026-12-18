import { describe, expect, it } from "vitest";

import type { SettingsView } from "../ipc/types.ts";
import { buildSave, fieldErrors, initialValues, planTest, refusedHotkeys, testMessage, tokenChange, type FormValues } from "./form.ts";

const VIEW: SettingsView = {
  settings: {
    serverUrl: "http://nas:8080",
    interfaceLanguage: "ja",
    hotkeys: { selectBox: "Ctrl+Alt+S", repeatBox: "Ctrl+Alt+D" },
    audioDevice: "",
    rememberedSources: {},
    marumoriStudyList: { enabled: false, listKey: "" },
  },
  hasToken: true,
  tokenError: null,
  loadError: null,
  hotkeyStatus: { selectBox: null, repeatBox: null },
};

const SAVED = { serverUrl: "http://nas:8080", hasToken: true };

function values(over: Partial<FormValues> = {}): FormValues {
  return { ...initialValues(VIEW), ...over };
}

describe("initialValues", () => {
  it("starts from the saved settings with no token typed", () => {
    expect(initialValues(VIEW)).toEqual({
      serverUrl: "http://nas:8080",
      token: "",
      removeToken: false,
      interfaceLanguage: "ja",
      selectHotkey: "Ctrl+Alt+S",
      repeatHotkey: "Ctrl+Alt+D",
      audioDevice: "",
    });
  });
});

describe("tokenChange", () => {
  it("keeps the saved token when nothing was pasted", () => {
    expect(tokenChange(values())).toEqual({ kind: "keep" });
  });
  it("sets a pasted token, trimmed", () => {
    expect(tokenChange(values({ token: "  vjt_abc \n" }))).toEqual({ kind: "set", value: "vjt_abc" });
  });
  it("clears the token when asked", () => {
    expect(tokenChange(values({ removeToken: true }))).toEqual({ kind: "clear" });
  });
  it("lets a pasted token win over removing", () => {
    expect(tokenChange(values({ removeToken: true, token: "vjt_x" }))).toEqual({ kind: "set", value: "vjt_x" });
  });
  it("treats whitespace as nothing pasted", () => {
    expect(tokenChange(values({ token: "   " }))).toEqual({ kind: "keep" });
  });
});

describe("buildSave", () => {
  it("builds the settings with the address written canonically", () => {
    const built = buildSave(values({ serverUrl: " HTTP://NAS:8080/ ", token: "t" }), SAVED);
    expect(built).toEqual({
      ok: true,
      settings: {
        serverUrl: "http://nas:8080",
        interfaceLanguage: "ja",
        hotkeys: { selectBox: "Ctrl+Alt+S", repeatBox: "Ctrl+Alt+D" },
        audioDevice: "",
      },
      token: { kind: "set", value: "t" },
    });
  });

  it("carries the chosen audio device into the settings", () => {
    const built = buildSave(values({ audioDevice: "{0.0.0.0}.{headset}" }), SAVED);
    expect(built.ok && built.settings.audioDevice).toBe("{0.0.0.0}.{headset}");
  });

  it("allows an empty address: not set up yet", () => {
    const built = buildSave(values({ serverUrl: "  " }), SAVED);
    expect(built.ok && built.settings.serverUrl).toBe("");
  });

  it("names every problem at once", () => {
    const built = buildSave(values({ serverUrl: "nas:8080", selectHotkey: "S", repeatHotkey: "" }), SAVED);
    expect(built).toEqual({
      ok: false,
      issues: [
        { field: "serverUrl", reason: "notHttp" },
        { field: "selectHotkey", reason: "needsModifier" },
        { field: "repeatHotkey", reason: "empty" },
      ],
    });
  });

  it("refuses the same hotkey twice", () => {
    const built = buildSave(values({ repeatHotkey: "Ctrl+Alt+S" }), SAVED);
    expect(built).toEqual({ ok: false, issues: [{ field: "sameHotkeys" }] });
  });

  it("asks for the token again when the address moves and the saved token is kept", () => {
    const built = buildSave(values({ serverUrl: "http://other:9090" }), SAVED);
    expect(built).toEqual({ ok: false, issues: [{ field: "tokenNeeded" }] });
  });

  it("lets the address move with a token typed, or the old one removed", () => {
    expect(buildSave(values({ serverUrl: "http://other:9090", token: "new" }), SAVED).ok).toBe(true);
    expect(buildSave(values({ serverUrl: "http://other:9090", removeToken: true }), SAVED).ok).toBe(true);
  });

  it("does not ask when there was no address or no token before, or the address is cleared", () => {
    expect(buildSave(values({ serverUrl: "http://other:9090" }), { serverUrl: "", hasToken: true }).ok).toBe(true);
    expect(buildSave(values({ serverUrl: "http://other:9090" }), { ...SAVED, hasToken: false }).ok).toBe(true);
    expect(buildSave(values({ serverUrl: "" }), SAVED).ok).toBe(true);
  });
});

describe("fieldErrors", () => {
  it("puts each problem next to its field", () => {
    expect(
      fieldErrors([
        { field: "serverUrl", reason: "hasCredentials" },
        { field: "selectHotkey", reason: "needsModifier" },
        { field: "repeatHotkey", reason: "unknownKey" },
      ]),
    ).toEqual({
      serverUrl: "scanner.serverCredentials",
      selectHotkey: "scanner.hotkeyNeedsModifier",
      repeatHotkey: "scanner.hotkeyInvalid",
    });
  });
  it("puts the token-needed problem next to the token", () => {
    expect(fieldErrors([{ field: "tokenNeeded" }])).toEqual({ token: "scanner.tokenNeeded" });
  });
  it("puts the two-the-same problem on the second hotkey", () => {
    expect(fieldErrors([{ field: "sameHotkeys" }])).toEqual({ repeatHotkey: "scanner.hotkeySame" });
  });
});

describe("refusedHotkeys", () => {
  it("lists the hotkeys Windows would not register", () => {
    const status = { selectBox: "taken", repeatBox: null };
    expect(refusedHotkeys(status, values())).toEqual([{ field: "selectHotkey", hotkey: "Ctrl+Alt+S" }]);
  });
});

describe("planTest", () => {
  const saved = { serverUrl: "http://nas:8080", hasToken: true };

  it("tests the typed address with the saved token", () => {
    expect(planTest(values(), saved)).toEqual({ ok: true, override: { baseUrl: "http://nas:8080", token: undefined } });
  });
  it("tests a pasted token without saving it", () => {
    expect(planTest(values({ token: " vjt_new " }), saved)).toEqual({
      ok: true,
      override: { baseUrl: "http://nas:8080", token: "vjt_new" },
    });
  });
  it("asks for an address first", () => {
    expect(planTest(values({ serverUrl: "" }), saved)).toEqual({ ok: false, key: "scanner.testNeedServer" });
  });
  it("names a badly written address", () => {
    expect(planTest(values({ serverUrl: "nas" }), saved)).toEqual({ ok: false, key: "scanner.serverNotHttp" });
  });
  it("asks for a token when none is saved or pasted", () => {
    expect(planTest(values(), { ...saved, hasToken: false })).toEqual({ ok: false, key: "scanner.testNeedToken" });
  });
  it("does not send the saved token when it is to be removed", () => {
    expect(planTest(values({ removeToken: true }), saved)).toEqual({ ok: false, key: "scanner.testNeedToken" });
  });
  it("does not send the saved token to a different address", () => {
    expect(planTest(values({ serverUrl: "http://other:9" }), saved)).toEqual({ ok: false, key: "scanner.testNeedToken" });
    expect(planTest(values({ serverUrl: "http://other:9", token: "t" }), saved).ok).toBe(true);
  });
});

describe("testMessage", () => {
  it("words each outcome", () => {
    expect(testMessage({ kind: "ok" })).toEqual({ key: "scanner.testOk" });
    expect(testMessage({ kind: "tokenUnreadable", message: "denied" })).toEqual({
      key: "scanner.tokenUnreadable",
      params: { message: "denied" },
    });
    expect(testMessage({ kind: "unauthorized" }).key).toBe("scanner.testUnauthorized");
    expect(testMessage({ kind: "forbidden" }).key).toBe("scanner.testForbidden");
    expect(testMessage({ kind: "unreachable" }).key).toBe("scanner.testUnreachable");
    expect(testMessage({ kind: "notServer", status: 404 })).toEqual({ key: "scanner.testNotServer", params: { status: 404 } });
    expect(testMessage({ kind: "failed", status: 500 })).toEqual({ key: "scanner.testFailed", params: { status: 500 } });
  });
});
