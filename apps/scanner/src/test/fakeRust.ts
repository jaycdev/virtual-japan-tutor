// A stand-in for the Rust side, for tests: a fake `invoke` and `listen`, and the packed reply
// `api_request` gives (src-tauri/src/http.rs).

import type { Bridge, Invoke, InvokeArgs, Listen } from "../ipc/bridge.ts";

/** Packs a reply the way http.rs does: a length, a JSON head, then the body. */
export function packResponse(status: number, body: string | Uint8Array = "", contentType: string | null = "application/json"): Uint8Array {
  const bodyBytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const head = new TextEncoder().encode(JSON.stringify({ status, contentType }));
  const out = new Uint8Array(4 + head.length + bodyBytes.length);
  new DataView(out.buffer).setUint32(0, head.length, false);
  out.set(head, 4);
  out.set(bodyBytes, 4 + head.length);
  return out;
}

export function jsonReply(status: number, value: unknown): Uint8Array {
  return packResponse(status, JSON.stringify(value));
}

export interface InvokeCall {
  command: string;
  args: InvokeArgs | undefined;
  headers: Record<string, string>;
}

export type Handler = (call: InvokeCall) => unknown;

/** A fake `invoke` that records every call and answers with `handler`. */
export function fakeInvoke(handler: Handler): Invoke & { calls: InvokeCall[] } {
  const calls: InvokeCall[] = [];
  const invoke = (async (command: string, args?: InvokeArgs, options?: { headers?: Record<string, string> }) => {
    const call = { command, args, headers: options?.headers ?? {} };
    calls.push(call);
    return handler(call);
  }) as Invoke & { calls: InvokeCall[] };
  invoke.calls = calls;
  return invoke;
}

/** A fake `listen` whose events the test fires by hand. */
export function fakeListen() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const listen: Listen = async <T>(event: string, handler: (payload: T) => void) => {
    const set = handlers.get(event) ?? new Set();
    set.add(handler as (payload: unknown) => void);
    handlers.set(event, set);
    return () => {
      set.delete(handler as (payload: unknown) => void);
    };
  };
  return {
    listen,
    emit(event: string, payload: unknown) {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
    listenerCount(event: string) {
      return handlers.get(event)?.size ?? 0;
    },
  };
}

export function fakeBridge(handler: Handler) {
  const invoke = fakeInvoke(handler);
  const events = fakeListen();
  const bridge: Bridge = { invoke, listen: events.listen };
  return { bridge, invoke, events };
}
