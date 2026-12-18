import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BADGE_ID } from "./badge.ts";
import { startCompanion } from "./runtime.ts";
import taberu from "./test/fixtures/taberu.__data.json";
import { fakeGm, jsonAnswer, type FakeGm } from "./test/fakeGm.ts";
import { WATCH_INTERVAL_MS, type WatchedWindow } from "./watcher.ts";

// The Companion on MaruMori's pages, end to end over a fake userscript manager and a fake
// MaruMori: a word page in, a count of Mined Sentences out.

const ORIGIN = "https://vjt.example.com";
const TOKEN = "device-token-value-1234567890";
const TABERU_PAGE = "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B";

/** MaruMori's data routes: 食べる for key 37438, a not-found for anything else. */
function fakeMaruMori(overrides: Record<string, () => Promise<Response>> = {}) {
  const asked: string[] = [];
  const fetchImpl = async (input: string) => {
    asked.push(input);
    const path = input.split("?")[0] ?? "";
    const override = overrides[path];
    if (override) return override();
    if (path === "/dictionary/vocabulary/37438/__data.json") return Response.json(taberu);
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, asked };
}

function badgeText(): string | null {
  return document.getElementById(BADGE_ID)?.shadowRoot?.querySelector(".badge")?.textContent ?? null;
}

const flush = () => vi.advanceTimersByTimeAsync(0);

function start(gm: FakeGm, maruMori = fakeMaruMori(), serverOrigin = ORIGIN) {
  const stop = startCompanion({
    gm,
    win: window as unknown as Window & WatchedWindow,
    fetch: maruMori.fetchImpl,
    serverOrigin,
  });
  return { stop, maruMori };
}

function goTo(href: string) {
  window.history.pushState({}, "", href);
}

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  goTo(TABERU_PAGE);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("a word page", () => {
  it("finds the entry's JMdict id from the page's own data and shows how many Mined Sentences it has", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    ({ stop } = start(gm));
    await flush();

    expect(badgeText()).toBe("Mined Sentences: 3");
    expect(gm.requests).toHaveLength(1);
    const call = new URL(gm.requests[0]?.url ?? "");
    expect(call.origin).toBe(ORIGIN);
    expect(call.pathname).toBe("/mining/sentences");
    expect(call.searchParams.get("entSeq")).toBe("1358280");
    expect(call.searchParams.get("limit")).toBe("1");
    expect(gm.requests[0]?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("asks MaruMori for the page's data route with the form the page shows", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 0, limit: 1, offset: 0 }));
    const started = start(gm);
    ({ stop } = started);
    await flush();
    expect(started.maruMori.asked).toEqual(["/dictionary/vocabulary/37438/__data.json?form=%E9%A3%9F%E3%81%B9%E3%82%8B"]);
  });

  it("says when the word has none", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 0, limit: 1, offset: 0 }));
    ({ stop } = start(gm));
    await flush();
    expect(badgeText()).toBe("Mined Sentences: 0");
  });

  it("speaks the Interface Language it was given, with furigana left off", async () => {
    const gm = fakeGm({ deviceToken: TOKEN, language: "ja" });
    gm.answer(jsonAnswer(200, { items: [], total: 2, limit: 1, offset: 0 }));
    ({ stop } = start(gm));
    await flush();
    expect(badgeText()).toBe("採集した文：2");
  });
});

describe("moving about MaruMori", () => {
  it("follows the Learner from word to word without a page load", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    const maruMori = fakeMaruMori({
      "/dictionary/vocabulary/99/__data.json": async () =>
        Response.json({
          nodes: [{ type: "data", data: [{ vocabulary: 1 }, { id: 2 }, "1000"] }],
        }),
    });
    ({ stop } = start(gm, maruMori));
    await flush();
    expect(badgeText()).toBe("Mined Sentences: 3");

    gm.answer(jsonAnswer(200, { items: [], total: 1, limit: 1, offset: 0 }));
    goTo("https://marumori.io/dictionary/vocabulary/99");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);

    expect(badgeText()).toBe("Mined Sentences: 1");
    expect(new URL(gm.requests.at(-1)?.url ?? "").searchParams.get("entSeq")).toBe("1000");
  });

  it("takes the badge away on a page that is not a word's, and brings it back", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    ({ stop } = start(gm));
    await flush();
    expect(badgeText()).toBe("Mined Sentences: 3");

    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(badgeText()).toBeNull();
    expect(document.getElementById(BADGE_ID)).toBeNull();

    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(badgeText()).toBe("Mined Sentences: 3");
  });

  it("reads MaruMori's data for a word once while the page stays open", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    const { maruMori } = start(gm);
    stop = undefined;
    await flush();
    goTo("https://marumori.io/dictionary");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(maruMori.asked).toHaveLength(1);
    expect(gm.requests).toHaveLength(2);
  });

  it("does not draw the answer for a word the Learner has already left", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    let release: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const maruMori = fakeMaruMori({ "/dictionary/vocabulary/37438/__data.json": () => slow });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    ({ stop } = start(gm, maruMori));
    await flush();

    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    release(Response.json(taberu));
    await flush();

    expect(badgeText()).toBeNull();
    expect(gm.requests).toEqual([]);
  });
});

describe("the Device Token", () => {
  it("asks for it on a word page when there is none, and shows the count once it is pasted", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(`  ${TOKEN}  `);
    ({ stop } = start(gm));
    await flush();

    expect(badgeText()).toBe("Companion: add your Device Token");
    expect(gm.requests).toEqual([]);

    gm.answer(jsonAnswer(200, { items: [], total: 4, limit: 1, offset: 0 }));
    (document.getElementById(BADGE_ID)?.shadowRoot?.querySelector("button.badge") as HTMLButtonElement).click();
    await flush();

    expect(prompt).toHaveBeenCalledWith("Paste the Device Token you made in Settings > Connected devices.", "");
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(badgeText()).toBe("Mined Sentences: 4");
    expect(gm.requests[0]?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
    prompt.mockRestore();
  });

  it("can be set from the manager's menu, and leaves it alone when the prompt is cancelled", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    ({ stop } = start(gm));
    await flush();

    expect(gm.menu.map((entry) => entry.name)).toEqual(["Set Device Token"]);
    gm.menu[0]?.onClick();
    await flush();
    expect(gm.store.has("deviceToken")).toBe(false);

    prompt.mockReturnValue(TOKEN);
    gm.answer(jsonAnswer(200, { items: [], total: 1, limit: 1, offset: 0 }));
    gm.menu[0]?.onClick();
    await flush();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(badgeText()).toBe("Mined Sentences: 1");
    prompt.mockRestore();
  });

  it("says the server refused it, and lets the Learner set another", async () => {
    const gm = fakeGm({ deviceToken: "revoked" });
    gm.answer(jsonAnswer(401, { code: "unauthorized", message: "no" }));
    ({ stop } = start(gm));
    await flush();
    expect(badgeText()).toBe("Companion: your server refused the token. Set a new one.");
    expect(document.getElementById(BADGE_ID)?.shadowRoot?.querySelector("button.badge")).not.toBeNull();
  });

  it("never puts the token on MaruMori's page", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    ({ stop } = start(gm));
    await flush();
    expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    expect(document.getElementById(BADGE_ID)?.shadowRoot?.innerHTML).not.toContain(TOKEN);
  });
});

describe("when something is wrong", () => {
  it("says so when the server cannot be reached", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer({ kind: "error" });
    ({ stop } = start(gm));
    await flush();
    expect(badgeText()).toBe("Companion: cannot reach your server");
  });

  it("says so when MaruMori's data cannot be read, and tries again on the next visit", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    let broken = true;
    const maruMori = fakeMaruMori({
      "/dictionary/vocabulary/37438/__data.json": async () => (broken ? new Response("no", { status: 500 }) : Response.json(taberu)),
    });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    ({ stop } = start(gm, maruMori));
    await flush();
    expect(badgeText()).toBe("Companion: could not load Mined Sentences");

    broken = false;
    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(badgeText()).toBe("Mined Sentences: 3");
  });

  it("shows nothing when the page's data is not a word's", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    const maruMori = fakeMaruMori({ "/dictionary/vocabulary/37438/__data.json": async () => Response.json({ nodes: [] }) });
    ({ stop } = start(gm, maruMori));
    await flush();
    expect(badgeText()).toBeNull();
    expect(gm.requests).toEqual([]);
  });

  it("calls no server at all when this copy was not served by one", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    ({ stop } = start(gm, fakeMaruMori(), "@@VJT_SERVER_ORIGIN@@"));
    await flush();
    expect(badgeText()).toBe("Companion: install this script from your server’s Connected devices page");
    expect(gm.requests).toEqual([]);
  });
});

describe("stopping", () => {
  it("removes the badge and stops watching", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, { items: [], total: 3, limit: 1, offset: 0 }));
    const started = start(gm);
    await flush();
    started.stop();
    expect(document.getElementById(BADGE_ID)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
