// A userscript manager for tests: GM_xmlhttpRequest answered by the test, and GM storage and
// menu in memory. It records every request so a test can say what was sent, and to where.

import type { Gm, GmRequest, GmResponse } from "../gm.ts";

export type FakeAnswer =
  | { kind: "response"; response: GmResponse }
  | { kind: "error" }
  | { kind: "timeout" }
  | { kind: "silence" };

export interface FakeGm extends Gm {
  /** Every request, in order. */
  requests: GmRequest[];
  /** What the manager stores, by key. */
  store: Map<string, string>;
  /** The menu entries the script has registered and not taken away. */
  menu: { id: number; name: string; onClick: () => void }[];
  /** Whether the manager can take a menu entry away (GM_unregisterMenuCommand was granted). */
  canUnregister: boolean;
  /** How to answer the next requests (the last answer repeats). */
  answer(...answers: FakeAnswer[]): void;
}

const bytes = (text: string): ArrayBuffer => {
  const copy = new TextEncoder().encode(text);
  return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer;
};

/** A JSON answer, with the headers a real server would send. */
export function jsonAnswer(status: number, body: unknown): FakeAnswer {
  return {
    kind: "response",
    response: {
      status,
      statusText: "",
      responseHeaders: "content-type: application/json\r\ncache-control: private\r\n",
      response: bytes(JSON.stringify(body)),
    },
  };
}

export function fakeGm(initial: Record<string, string> = {}): FakeGm {
  const answers: FakeAnswer[] = [];
  let nextMenuId = 0;
  const gm: FakeGm = {
    requests: [],
    store: new Map(Object.entries(initial)),
    menu: [],
    canUnregister: true,
    answer(...next) {
      answers.splice(0, answers.length, ...next);
    },
    xmlHttpRequest(request) {
      gm.requests.push(request);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      queueMicrotask(() => {
        switch (answer?.kind) {
          case "response":
            request.onload(answer.response);
            break;
          case "error":
            request.onerror({});
            break;
          case "timeout":
            request.ontimeout({});
            break;
          default:
            break;
        }
      });
    },
    async getValue(key, fallback) {
      return gm.store.get(key) ?? fallback;
    },
    async setValue(key, value) {
      gm.store.set(key, value ?? "");
    },
    registerMenuCommand(name, onClick) {
      const id = ++nextMenuId;
      gm.menu.push({ id, name, onClick });
      return id;
    },
    unregisterMenuCommand(id) {
      if (!gm.canUnregister) return false;
      gm.menu = gm.menu.filter((entry) => entry.id !== id);
      return true;
    },
  };
  return gm;
}
