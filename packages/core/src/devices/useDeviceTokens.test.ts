import { act, renderHook, waitFor } from "@testing-library/react";
import { createApiClient, type DeviceToken } from "@vjt/api-client";
import { createElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { InterfaceLanguageProvider } from "../i18n/context.ts";
import type { InterfaceLanguage } from "../i18n/language.ts";
import { useDeviceTokens } from "./useDeviceTokens.ts";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SCANNER: DeviceToken = {
  id: "d-1",
  name: "Scanner",
  scopes: ["mining:write", "mining:read"],
  createdAt: "2026-11-01T10:00:00Z",
  lastUsedAt: null,
};

/** A server that keeps the tokens in memory and records every write it was sent. */
function server(initial: DeviceToken[] = [SCANNER], options: { listFails?: boolean } = {}) {
  const flags = { ...options };
  let tokens = [...initial];
  const writes: { method: string; path: string; body: unknown }[] = [];
  const client = createApiClient({
    baseUrl: "http://api.test",
    fetch: async (req) => {
      const path = new URL(req.url).pathname;
      const body = req.method === "POST" ? await req.json() : undefined;
      if (req.method !== "GET") writes.push({ method: req.method, path, body });
      if (path === "/device-tokens" && req.method === "GET") {
        return flags.listFails ? json(500, { code: "internal", message: "boom" }) : json(200, tokens);
      }
      if (path === "/device-tokens" && req.method === "POST") {
        const input = body as { name: string; scopes: DeviceToken["scopes"] };
        if (input.name === "") return json(400, { code: "invalid_device_token", message: "name and scopes are required" });
        const made: DeviceToken = {
          id: `d-${tokens.length + 1}`,
          name: input.name,
          scopes: input.scopes,
          createdAt: "2026-11-02T10:00:00Z",
          lastUsedAt: null,
        };
        tokens = [...tokens, made];
        return json(201, { token: "secret-token-value", deviceToken: made });
      }
      const match = path.match(/^\/device-tokens\/([^/]+)$/);
      if (match && req.method === "DELETE") {
        if (!tokens.some((t) => t.id === match[1])) return json(404, { code: "not_found", message: "not found" });
        tokens = tokens.filter((t) => t.id !== match[1]);
        return new Response(null, { status: 204 });
      }
      return json(500, { message: `unexpected ${req.method} ${path}` });
    },
  });
  return { client, writes, flags };
}

const wrapperFor =
  (language: InterfaceLanguage) =>
  ({ children }: { children: ReactNode }) =>
    createElement(InterfaceLanguageProvider, { language, setLanguage: () => undefined, children });
const wrapper = wrapperFor("en");

describe("useDeviceTokens", () => {
  it("loads the tokens in the order the server lists them", async () => {
    const second: DeviceToken = { ...SCANNER, id: "d-2", name: "Companion", scopes: ["mining:read", "mining:delete"] };
    const { client } = server([SCANNER, second]);
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    expect(result.current.state.status).toBe("loading");
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(result.current.state).toEqual({ status: "ready", tokens: [SCANNER, second] });
    expect(result.current.created).toBeNull();
  });

  it("holds a failed load as a line in the Interface Language, and loads again on reload", async () => {
    const { client, flags } = server([SCANNER], { listFails: true });
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper: wrapperFor("ja") });
    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state).toEqual({ status: "error", message: "サーバー側で問題が起きました" });
    flags.listFails = false;
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.state).toEqual({ status: "ready", tokens: [SCANNER] }));
  });

  it("adds a Scanner with mining:write and mining:read, keeps the secret once and lists the new row", async () => {
    const { client, writes } = server();
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    let outcome: Awaited<ReturnType<typeof result.current.addScanner>> | undefined;
    await act(async () => {
      outcome = await result.current.addScanner("  Desk Scanner ");
    });

    expect(outcome).toEqual({ ok: true });
    expect(writes).toEqual([
      { method: "POST", path: "/device-tokens", body: { name: "Desk Scanner", scopes: ["mining:write", "mining:read"] } },
    ]);
    expect(result.current.created?.token).toBe("secret-token-value");
    expect(result.current.created?.deviceToken.name).toBe("Desk Scanner");
    expect(result.current.state).toMatchObject({ status: "ready" });
    if (result.current.state.status === "ready") expect(result.current.state.tokens.map((t) => t.name)).toEqual(["Scanner", "Desk Scanner"]);
    // The list itself never carries a secret.
    expect(JSON.stringify(result.current.state)).not.toContain("secret-token-value");
  });

  it("forgets the secret when it is dismissed, and a fresh mount cannot bring it back", async () => {
    const { client } = server();
    const first = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(first.result.current.state.status).toBe("ready"));
    await act(async () => {
      await first.result.current.addScanner("Scanner");
    });
    expect(first.result.current.created).not.toBeNull();

    act(() => first.result.current.dismissCreated());
    expect(first.result.current.created).toBeNull();
    // The row stays; only the secret goes.
    if (first.result.current.state.status === "ready") expect(first.result.current.state.tokens).toHaveLength(2);

    await act(async () => {
      await first.result.current.addScanner("Another");
    });
    first.unmount();
    const second = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(second.result.current.state.status).toBe("ready"));
    expect(second.result.current.created).toBeNull();
  });

  it("adds a Companion with mining:read and mining:delete, and keeps the secret once", async () => {
    const { client, writes } = server([]);
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    await act(async () => {
      expect(await result.current.addCompanion(" MaruMori Companion ")).toEqual({ ok: true });
    });
    expect(writes).toEqual([
      { method: "POST", path: "/device-tokens", body: { name: "MaruMori Companion", scopes: ["mining:read", "mining:delete"] } },
    ]);
    expect(result.current.created?.token).toBe("secret-token-value");
    expect(result.current.created?.deviceToken.scopes).toEqual(["mining:read", "mining:delete"]);
  });

  it("can make a token with other scopes, so a second kind of device slots in", async () => {
    const { client, writes } = server([]);
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    await act(async () => {
      await result.current.create("MaruMori Companion", ["mining:read", "mining:delete"]);
    });
    expect(writes[0]?.body).toEqual({ name: "MaruMori Companion", scopes: ["mining:read", "mining:delete"] });
  });

  it("reports the server's refusal, in Japanese when asked, and keeps no secret", async () => {
    const { client } = server();
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper: wrapperFor("ja") });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.addScanner>> | undefined;
    await act(async () => {
      outcome = await result.current.addScanner("   ");
    });
    expect(outcome).toEqual({ ok: false, message: "デバイスの名前は1〜60文字にしてください" });
    expect(result.current.created).toBeNull();
  });

  it("says so when the server cannot be reached, on create and on revoke", async () => {
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: async (req) => {
        if (req.method === "GET") return json(200, [SCANNER]);
        throw new TypeError("network down");
      },
    });
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    let created: Awaited<ReturnType<typeof result.current.addScanner>> | undefined;
    let revoked: Awaited<ReturnType<typeof result.current.revoke>> | undefined;
    await act(async () => {
      created = await result.current.addScanner("Scanner");
      revoked = await result.current.revoke("d-1");
    });
    expect(created).toEqual({ ok: false, message: "Cannot reach the server" });
    expect(revoked).toEqual({ ok: false, message: "Cannot reach the server" });
  });

  it("revokes a token and drops its row", async () => {
    const { client, writes } = server();
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.revoke>> | undefined;
    await act(async () => {
      outcome = await result.current.revoke("d-1");
    });
    expect(outcome).toEqual({ ok: true });
    expect(writes).toEqual([{ method: "DELETE", path: "/device-tokens/d-1", body: undefined }]);
    expect(result.current.state).toEqual({ status: "ready", tokens: [] });
  });

  it("clears the secret on screen when that very token is revoked, and leaves another's alone", async () => {
    const { client } = server();
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    await act(async () => {
      await result.current.addScanner("New one");
    });
    const madeId = result.current.created?.deviceToken.id ?? "";

    await act(async () => {
      await result.current.revoke("d-1");
    });
    expect(result.current.created?.deviceToken.id).toBe(madeId);

    await act(async () => {
      await result.current.revoke(madeId);
    });
    expect(result.current.created).toBeNull();
  });

  it("reports a revoke the server refuses, and keeps the list", async () => {
    const { client } = server();
    const { result } = renderHook(() => useDeviceTokens(client), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    let outcome: Awaited<ReturnType<typeof result.current.revoke>> | undefined;
    await act(async () => {
      outcome = await result.current.revoke("nope");
    });
    expect(outcome).toEqual({ ok: false, message: "not found" });
    expect(result.current.state).toMatchObject({ status: "ready" });
  });
});
