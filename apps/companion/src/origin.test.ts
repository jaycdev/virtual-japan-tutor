import { describe, expect, it } from "vitest";
import { normalizeOrigin, sameOrigin, serverOriginProblem } from "./origin.ts";

describe("the origin as a browser writes it", () => {
  it("drops the default port and lower-cases the host", () => {
    expect(normalizeOrigin("https://vjt.example:443/x")).toBe("https://vjt.example");
    expect(normalizeOrigin("http://VJT.Example:80")).toBe("http://vjt.example");
    expect(normalizeOrigin("https://vjt.example:8443")).toBe("https://vjt.example:8443");
    expect(normalizeOrigin("http://[0:0:0:0:0:0:0:1]:8080")).toBe("http://[::1]:8080");
  });

  it("is null for what is not an http(s) address", () => {
    for (const address of ["", "vjt.example", "ftp://vjt.example", "javascript:alert(1)", "@@VJT_SERVER_ORIGIN@@"]) {
      expect(normalizeOrigin(address), address).toBeNull();
    }
  });

  it("makes https://host:443 and https://host the same origin, and nothing else the same", () => {
    expect(sameOrigin("https://vjt.example:443", "https://vjt.example/mining")).toBe(true);
    expect(sameOrigin("https://vjt.example", "http://vjt.example")).toBe(false);
    expect(sameOrigin("https://vjt.example", "https://vjt.example:8443")).toBe(false);
    expect(sameOrigin("https://vjt.example", "https://evil.vjt.example")).toBe(false);
    expect(sameOrigin("nonsense", "nonsense")).toBe(false);
  });
});

describe("whether the Device Token may be sent to an origin", () => {
  it("allows https anywhere", () => {
    expect(serverOriginProblem("https://vjt.example")).toBeNull();
    expect(serverOriginProblem("https://8.8.8.8:8443")).toBeNull();
  });

  it("allows plain http only inside the Learner's own network", () => {
    for (const origin of [
      "http://localhost:8080",
      "http://app.localhost",
      "http://127.0.0.1:8080",
      "http://127.8.9.10",
      "http://[::1]:8080",
      "http://10.1.2.3:8080",
      "http://172.16.0.1",
      "http://172.31.255.255",
      "http://192.168.1.20:8080",
      "http://nas.local:8080",
    ]) {
      expect(serverOriginProblem(origin), origin).toBeNull();
    }
  });

  it("refuses plain http anywhere else", () => {
    for (const origin of [
      "http://vjt.example",
      "http://172.32.0.1",
      "http://172.15.0.1",
      "http://11.0.0.1",
      "http://192.169.1.1",
      "http://8.8.8.8",
      "http://localhost.evil.example",
      "http://notlocal",
      "http://evil.local.example",
    ]) {
      expect(serverOriginProblem(origin), origin).toBe("insecure");
    }
  });

  it("says invalid for something that is not an origin", () => {
    expect(serverOriginProblem("@@VJT_SERVER_ORIGIN@@")).toBe("invalid");
  });
});
