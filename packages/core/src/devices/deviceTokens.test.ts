import { describe, expect, it } from "vitest";
import {
  COMPANION_SCOPES,
  companionScriptUrl,
  deviceAbilityKeys,
  deviceDate,
  companionWouldBeInsecure,
  isCompanionToken,
  isValidDeviceName,
  SCANNER_SCOPES,
} from "./deviceTokens.ts";

describe("deviceAbilityKeys", () => {
  it("names each scope in plain words, in the token's own order", () => {
    expect(deviceAbilityKeys(["mining:write", "mining:read"])).toEqual(["devices.scopeWrite", "devices.scopeRead"]);
    expect(deviceAbilityKeys(["mining:delete"])).toEqual(["devices.scopeDelete"]);
  });

  it("leaves out a scope it has never heard of, and never says a raw scope string", () => {
    expect(deviceAbilityKeys(["mining:read", "billing:write", "constructor"])).toEqual(["devices.scopeRead"]);
  });
});

describe("the Scanner's token", () => {
  it("asks for mining:write and mining:read, and nothing that deletes", () => {
    expect([...SCANNER_SCOPES].sort()).toEqual(["mining:read", "mining:write"]);
  });
});

describe("the Companion's token", () => {
  it("asks for mining:read and mining:delete, and nothing that writes", () => {
    expect([...COMPANION_SCOPES].sort()).toEqual(["mining:delete", "mining:read"]);
  });

  it("is told from a Scanner's by being able to delete without writing", () => {
    expect(isCompanionToken(COMPANION_SCOPES)).toBe(true);
    expect(isCompanionToken(SCANNER_SCOPES)).toBe(false);
    expect(isCompanionToken(["mining:read"])).toBe(false);
    expect(isCompanionToken(["mining:write", "mining:read", "mining:delete"])).toBe(false);
  });
});

describe("isValidDeviceName", () => {
  it("takes 1 to 60 characters once trimmed, counting characters not UTF-16 units", () => {
    expect(isValidDeviceName("Scanner")).toBe(true);
    expect(isValidDeviceName("   ")).toBe(false);
    expect(isValidDeviceName("")).toBe(false);
    expect(isValidDeviceName("a".repeat(60))).toBe(true);
    expect(isValidDeviceName("a".repeat(61))).toBe(false);
    expect(isValidDeviceName("𠮷".repeat(60))).toBe(true);
  });
});

describe("deviceDate", () => {
  const flat = (text: ReturnType<typeof deviceDate>) => text.map((segment) => segment.text).join("");

  it("writes the instant in the Interface Language, as the other settings screens do", () => {
    expect(flat(deviceDate("2026-11-01T12:00:00Z", "en"))).toMatch(/^November [12], \d{2}:\d{2}$/);
    expect(flat(deviceDate("2026-11-01T12:00:00Z", "ja"))).toMatch(/^11月[12]日 \d{2}:\d{2}$/);
  });

  it("puts readings over the kanji with furigana", () => {
    expect(deviceDate("2026-11-01T12:00:00Z", "ja-furigana").some((segment) => segment.ruby !== undefined)).toBe(true);
  });
});

describe("companionScriptUrl", () => {
  it("is the script on the page's own origin, carrying that origin as the hint", () => {
    expect(companionScriptUrl("https://vjt.example.com")).toBe(
      "https://vjt.example.com/companion.user.js?origin=https%3A%2F%2Fvjt.example.com",
    );
  });

  it("keeps a port, and escapes the origin so it stays one query value", () => {
    expect(companionScriptUrl("http://192.168.1.10:8080")).toBe(
      "http://192.168.1.10:8080/companion.user.js?origin=http%3A%2F%2F192.168.1.10%3A8080",
    );
    expect(companionScriptUrl("https://[::1]:8443")).toBe("https://[::1]:8443/companion.user.js?origin=https%3A%2F%2F%5B%3A%3A1%5D%3A8443");
  });
});

describe("companionWouldBeInsecure", () => {
  it("is true when the page is https and the server would write an http origin into the script", () => {
    expect(companionWouldBeInsecure("https:", "http://vjt.example.com")).toBe(true);
    expect(companionWouldBeInsecure("https:", "HTTP://vjt.example.com:8080")).toBe(true);
  });

  it("is false when the server writes the https origin the Learner is using", () => {
    expect(companionWouldBeInsecure("https:", "https://vjt.example.com")).toBe(false);
  });

  it("is false for a page that is not https itself, and for an answer it cannot read", () => {
    expect(companionWouldBeInsecure("http:", "http://192.168.1.10:8080")).toBe(false);
    expect(companionWouldBeInsecure("https:", null)).toBe(false);
    expect(companionWouldBeInsecure("https:", "")).toBe(false);
    expect(companionWouldBeInsecure("https:", "not an origin")).toBe(false);
  });
});
