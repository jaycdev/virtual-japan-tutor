import type { ApiClient, DeviceToken, DeviceTokenScope } from "@vjt/api-client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";
import type { ActionResult } from "../useAiSettings.ts";
import { COMPANION_SCOPES, SCANNER_SCOPES } from "./deviceTokens.ts";

export type DeviceTokensState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; tokens: DeviceToken[] };

type HeldDeviceTokensState =
  | { status: "loading" }
  | { status: "error"; failure: Failure }
  | { status: "ready"; tokens: DeviceToken[] };

/** A token just made: the secret, which the server shows once, and the row it belongs to. */
export interface CreatedDeviceToken {
  token: string;
  deviceToken: DeviceToken;
}

export interface DeviceTokens {
  /** The Learner's Device Tokens, oldest first as the server lists them. Never holds a secret. */
  state: DeviceTokensState;
  /**
   * The token that was just created, kept only until `dismissCreated`: the secret
   * exists nowhere else (the server stores its hash), so it lives in this hook's
   * state and nowhere persistent, and a reload or a new mount does not bring it back.
   */
  created: CreatedDeviceToken | null;
  /** Re-fetch after an error or an out-of-band change. */
  reload(): void;
  /**
   * Makes a token with the given scopes and keeps it in `created`. A new token
   * replaces one that was still showing. `name` is trimmed.
   */
  create(name: string, scopes: readonly DeviceTokenScope[]): Promise<ActionResult>;
  /** The Scanner's token: `create` with the scopes the Scanner needs. */
  addScanner(name: string): Promise<ActionResult>;
  /** The MaruMori Companion's token: `create` with the scopes the Companion needs. */
  addCompanion(name: string): Promise<ActionResult>;
  /** Deletes the token; the device using it is refused from its next request. */
  revoke(id: string): Promise<ActionResult>;
  /** Forgets the secret. After this the token cannot be shown again. */
  dismissCreated(): void;
}

/**
 * State and actions behind the Connected devices section (ADR 0021), shared by
 * web and Android. `client` must be a stable reference and must already
 * authenticate with a session (`useAuth`): these routes refuse a Device Token.
 * Like the other hooks it never rejects; failures land in `state` or in the
 * returned ActionResult, in the Learner's Interface Language.
 */
export function useDeviceTokens(client: ApiClient): DeviceTokens {
  const { language } = useInterfaceLanguage();
  const [held, setHeld] = useState<HeldDeviceTokensState>({ status: "loading" });
  const [created, setCreated] = useState<CreatedDeviceToken | null>(null);
  const [attempt, setAttempt] = useState(0);

  const fetchAll = useCallback(async (): Promise<HeldDeviceTokensState> => {
    try {
      const { data, error, response } = await client.GET("/device-tokens");
      if (data) return { status: "ready", tokens: data };
      return { status: "error", failure: apiFailure(error, response.status) };
    } catch {
      return { status: "error", failure: UNREACHABLE_FAILURE };
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    void fetchAll().then((next) => {
      if (!cancelled) setHeld(next);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchAll, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /** After a successful write, re-read without flashing the loading state; a failed re-read keeps the stale list. */
  const refresh = useCallback(async () => {
    const next = await fetchAll();
    if (next.status === "ready") setHeld(next);
  }, [fetchAll]);

  const create = useCallback(
    async (name: string, scopes: readonly DeviceTokenScope[]): Promise<ActionResult> => {
      try {
        const { data, error, response } = await client.POST("/device-tokens", {
          body: { name: name.trim(), scopes: [...scopes] },
        });
        if (!data) return { ok: false, message: renderFailure(language, apiFailure(error, response.status)) };
        setCreated({ token: data.token, deviceToken: data.deviceToken });
        await refresh();
        return { ok: true };
      } catch {
        return { ok: false, message: renderFailure(language, UNREACHABLE_FAILURE) };
      }
    },
    [client, language, refresh],
  );

  const addScanner = useCallback((name: string) => create(name, SCANNER_SCOPES), [create]);
  const addCompanion = useCallback((name: string) => create(name, COMPANION_SCOPES), [create]);

  const revoke = useCallback(
    async (id: string): Promise<ActionResult> => {
      try {
        const { error, response } = await client.DELETE("/device-tokens/{id}", { params: { path: { id } } });
        if (!response.ok) return { ok: false, message: renderFailure(language, apiFailure(error, response.status)) };
        // A revoked token's secret is worthless: do not leave it on screen.
        setCreated((shown) => (shown?.deviceToken.id === id ? null : shown));
        await refresh();
        return { ok: true };
      } catch {
        return { ok: false, message: renderFailure(language, UNREACHABLE_FAILURE) };
      }
    },
    [client, language, refresh],
  );

  const dismissCreated = useCallback(() => setCreated(null), []);

  const state = useMemo<DeviceTokensState>(() => {
    if (held.status !== "error") return held;
    return { status: "error", message: renderFailure(language, held.failure) };
  }, [held, language]);

  return { state, created, reload, create, addScanner, addCompanion, revoke, dismissCreated };
}
