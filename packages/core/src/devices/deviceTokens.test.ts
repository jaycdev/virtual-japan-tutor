import { describe, expect, it } from "vitest";
import { deviceAbilityKeys, deviceDate, isValidDeviceName, SCANNER_SCOPES } from "./deviceTokens.ts";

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
  it("writes digits only, year first", () => {
    expect(deviceDate("2026-11-01T12:00:00Z")).toMatch(/^2026-11-0[12]$/);
  });
});
