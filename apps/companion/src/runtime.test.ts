import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_ID } from "./panel.ts";
import { OBSERVE_DEBOUNCE_MS, OBSERVE_MAX_WAIT_MS, REVIEW_RETRY_MS, startCompanion } from "./runtime.ts";
import { SETTINGS_DIALOG_ID } from "./settingsDialog.ts";
import taberu from "./test/fixtures/taberu.__data.json";
import queue from "./test/fixtures/reviews.queue.json";
import { GmUnavailableError } from "./gm.ts";
import { bytes, fakeApi, fakeBlobUrls, type FakeApi } from "./test/fakeApi.ts";
import { fakeGm, jsonAnswer, type FakeGm } from "./test/fakeGm.ts";
import { reviewPageHtml, wordPageHtml } from "./test/marumoriDom.ts";
import { minedSentence, sentencePage } from "./test/sentences.ts";
import { PRELOAD_FRESH_MS } from "./preload.ts";
import { WATCH_INTERVAL_MS, type WatchedWindow } from "./watcher.ts";

// The Companion on MaruMori's pages, end to end over a fake userscript manager and a fake
// MaruMori: a word page or a review in, the panel with the word's Mined Sentences out.

const ORIGIN = "https://vjt.example.com";
const TOKEN = "device-token-value-1234567890";
const TABERU_PAGE = "https://marumori.io/dictionary/vocabulary/37438?form=%E9%A3%9F%E3%81%B9%E3%82%8B";
const REVIEW_PAGE = "https://marumori.io/study-lists/reviews?studyListKey=abc";
const QUEUE_URL = "https://api.marumori.io/session/reviews?studyListKey=abc";

const THREE = [
  minedSentence({ id: "s3", text: "三番目の食べる文。" }),
  minedSentence({ id: "s2", text: "二番目の食べる文。" }),
  minedSentence({ id: "s1", text: "一番目の食べる文。" }),
];
const threeAnswer = () => jsonAnswer(200, sentencePage(THREE));

/** MaruMori's own routes: 食べる's word data, and the review queue. */
function fakeMaruMori(overrides: Record<string, () => Promise<Response>> = {}) {
  const asked: string[] = [];
  const fetchImpl = async (input: string) => {
    asked.push(input);
    const override = overrides[input.split("?")[0] ?? ""];
    if (override) return override();
    if (input.startsWith("/dictionary/vocabulary/37438/__data.json")) return Response.json(taberu);
    if (input.startsWith("https://api.marumori.io/session/reviews")) return Response.json(queue);
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, asked };
}

const host = () => document.getElementById(PANEL_ID);
const panelRoot = () => host()?.shadowRoot ?? null;
const panelText = () => panelRoot()?.querySelector(".panel")?.textContent ?? null;
const sentenceText = () => panelRoot()?.querySelector(".sentence")?.textContent ?? null;

/** Lets the Companion's pending work, its debounce and the fake manager's answers finish. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(OBSERVE_DEBOUNCE_MS + 10);
  await vi.advanceTimersByTimeAsync(0);
};

function start(gm: FakeGm, maruMori = fakeMaruMori(), serverOrigin = ORIGIN) {
  const stop = startCompanion({
    gm,
    win: window as unknown as Window & WatchedWindow,
    fetch: maruMori.fetchImpl,
    serverOrigin,
    shadowMode: "open",
    // Events a test makes are never trusted, as a page script's are not.
    isUserEvent: () => true,
  });
  return { stop, maruMori };
}

function goTo(href: string) {
  window.history.pushState({}, "", href);
}

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  document.documentElement.className = "";
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement.className = "";
});

describe("a word page", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("finds the entry's JMdict id from the page's own data and shows the panel just before Example Sentences", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();

    expect(started.maruMori.asked).toEqual(["/dictionary/vocabulary/37438/__data.json?form=%E9%A3%9F%E3%81%B9%E3%82%8B"]);
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(host()?.nextElementSibling?.className).toBe("example_sentences");
    const call = new URL(gm.requests[0]?.url ?? "");
    expect(call.origin).toBe(ORIGIN);
    expect(call.pathname).toBe("/mining/sentences");
    expect(call.searchParams.get("entSeq")).toBe("1358280");
    expect(gm.requests[0]?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("goes after Definitions when there is no Example Sentences, and moves when that heading shows up", async () => {
    document.body.innerHTML = wordPageHtml({ examples: false });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("info")).toBe(true);

    document.body.innerHTML = wordPageHtml();
    await settle();
    expect(host()?.nextElementSibling?.className).toBe("example_sentences");
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("is put back when MaruMori redraws the page without it, and the panel keeps its place in the sentences", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    const before = host();
    panelRoot()?.querySelector<HTMLButtonElement>('[aria-label="Next sentence"]')?.click();
    expect(sentenceText()).toBe("二番目の食べる文。");

    document.body.innerHTML = wordPageHtml();
    expect(host()).toBeNull();
    await settle();
    expect(host()).toBe(before);
    expect(host()?.nextElementSibling?.className).toBe("example_sentences");
    expect(sentenceText()).toBe("二番目の食べる文。");
    expect(gm.requests).toHaveLength(1);
  });

  it("does not move a panel that is already in place, however much else changes", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    const moved = vi.fn();
    new MutationObserver(moved).observe(document.body, { childList: true, subtree: true });
    for (let i = 0; i < 5; i++) document.querySelector(".stats_wrapper")?.append(document.createElement("i"));
    await settle();
    // Only the Learner's own five additions: the panel never moved.
    expect(moved.mock.calls.flatMap(([records]) => records).filter((r: MutationRecord) => [...r.addedNodes].includes(host() as Node))).toEqual([]);
  });

  it("follows the Learner from word to word without a page load", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const maruMori = fakeMaruMori({
      "/dictionary/vocabulary/99/__data.json": async () =>
        Response.json({ nodes: [{ type: "data", data: [{ vocabulary: 1 }, { id: 2 }, "1000"] }] }),
    });
    ({ stop } = start(gm, maruMori));
    await settle();

    gm.answer(jsonAnswer(200, sentencePage([minedSentence({ text: "別の語の文。" })])));
    goTo("https://marumori.io/dictionary/vocabulary/99");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();

    expect(sentenceText()).toBe("別の語の文。");
    expect(new URL(gm.requests.at(-1)?.url ?? "").searchParams.get("entSeq")).toBe("1000");
    expect(document.querySelectorAll(`#${PANEL_ID}`)).toHaveLength(1);
  });

  it("takes the panel away on a page that is not a word's or a review, and stops watching the page", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).not.toBeNull();

    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(host()).toBeNull();

    document.body.innerHTML = wordPageHtml();
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toHaveLength(1);

    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("reads MaruMori's data for a word once while the page stays open", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    const { maruMori } = started;
    await settle();
    goTo("https://marumori.io/dictionary");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();
    expect(maruMori.asked).toHaveLength(1);
    expect(gm.requests).toHaveLength(2);
  });

  it("does not draw the answer for a word the Learner has already left", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    let release: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const maruMori = fakeMaruMori({ "/dictionary/vocabulary/37438/__data.json": () => slow });
    gm.answer(threeAnswer());
    ({ stop } = start(gm, maruMori));
    await settle();

    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    release(Response.json(taberu));
    await settle();

    expect(host()).toBeNull();
    expect(gm.requests).toEqual([]);
  });

  it("shows nothing when the page's data is not a word's", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    const maruMori = fakeMaruMori({ "/dictionary/vocabulary/37438/__data.json": async () => Response.json({ nodes: [] }) });
    ({ stop } = start(gm, maruMori));
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toEqual([]);
  });

  it("says so, in one line, when MaruMori's data cannot be read, and tries again on the next visit", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    let broken = true;
    const maruMori = fakeMaruMori({
      "/dictionary/vocabulary/37438/__data.json": async () => (broken ? new Response("no", { status: 500 }) : Response.json(taberu)),
    });
    gm.answer(threeAnswer());
    ({ stop } = start(gm, maruMori));
    await settle();
    expect(panelText()).toBe("Companion: could not load Mined Sentences");

    broken = false;
    goTo("https://marumori.io/dashboard");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    goTo(TABERU_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("calls no server at all when this copy was not served by one", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    ({ stop } = start(gm, fakeMaruMori(), "@@VJT_SERVER_ORIGIN@@"));
    await settle();
    expect(panelText()).toBe("Companion: install this script from your server’s Connected devices page");
    expect(gm.requests).toEqual([]);
  });

  it("says so when there are no Mined Sentences", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(jsonAnswer(200, sentencePage([])));
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toBe("No mined sentences");
  });
});

describe("a copy that cannot work", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("says so, once, in the panel when the manager withheld the permissions it asked for", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.xmlHttpRequest = () => {
      throw new GmUnavailableError("GM_xmlhttpRequest");
    };
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toContain("did not give the script the permissions");
    expect(panelText()).not.toContain("could not load");
    await settle();
    expect(panelRoot()?.querySelectorAll("p")).toHaveLength(1);
  });

  it("refuses to send the token over plain http to a server beyond the Learner's own network, and says why", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    const started = start(gm, fakeMaruMori(), "http://vjt.example.com");
    ({ stop } = started);
    await settle();
    expect(panelText()).toContain("which is not https");
    expect(panelText()).toContain("http://vjt.example.com");
    expect(gm.requests).toEqual([]);
    expect(started.maruMori.asked).toEqual([]);
  });

  it.each(["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080", "http://192.168.1.20:8080", "http://10.0.0.5", "http://172.20.0.2", "http://nas.local"])(
    "sends the token to %s, which stays on the Learner's own network",
    async (origin) => {
      const gm = fakeGm({ deviceToken: TOKEN });
      gm.answer(threeAnswer());
      ({ stop } = start(gm, fakeMaruMori(), origin));
      await settle();
      expect(sentenceText()).toBe("三番目の食べる文。");
      expect(new URL(gm.requests[0]?.url ?? "").origin).toBe(new URL(origin).origin);
    },
  );

  it("takes the server's origin the way a browser writes it, with no default port", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm, fakeMaruMori(), "https://VJT.example.com:443"));
    await settle();
    expect(gm.requests[0]?.url.startsWith("https://vjt.example.com/mining/sentences")).toBe(true);
  });
});

const dialogHost = () => document.getElementById(SETTINGS_DIALOG_ID);
const dialogRoot = () => dialogHost()?.shadowRoot ?? null;
const SETTINGS_ENTRY = "Companion settings…";
/** The manager's one menu entry, as the Learner would click it. */
const openFromMenu = async (gm: FakeGm) => {
  gm.menu.find((entry) => entry.name === SETTINGS_ENTRY || entry.name === "コンパニオンの設定…")?.onClick();
  await settle();
};
const dialogButton = (name: string) => [...(dialogRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name);
const radio = (label: string) =>
  [...(dialogRoot()?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? [])].find((r) => r.parentElement?.textContent === label);
const checkbox = (label: string) =>
  [...(dialogRoot()?.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ?? [])].find((c) => c.parentElement?.textContent === label);
const change = (input: HTMLInputElement | undefined, value: boolean) => {
  if (!input) throw new Error("no such control in the settings dialog");
  input.checked = value;
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
const submitToken = (value: string) => {
  const input = dialogRoot()?.querySelector<HTMLInputElement>("input[type=password]");
  if (!input) throw new Error("no settings dialog");
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  dialogButton("Save")?.click();
};

describe("the Device Token", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("asks for it in the Companion's own dialog when there is none, never with window.prompt, and shows the sentences once it is pasted", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt");
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toContain("Companion: add your Device Token");
    expect(gm.requests).toEqual([]);

    gm.answer(threeAnswer());
    [...(panelRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Set Device Token")?.click();
    await settle();
    expect(dialogRoot()?.querySelector("input[type=password]")).not.toBeNull();
    expect(dialogRoot()?.textContent).toContain("No Device Token is saved.");
    expect(dialogRoot()?.textContent).toContain("Paste the Device Token you made in Settings > Connected devices.");
    submitToken(`  ${TOKEN}  `);
    await settle();

    expect(prompt).not.toHaveBeenCalled();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(gm.requests[0]?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    // It stays open for the other settings, and says a token is saved now, without showing it.
    expect(dialogHost()).not.toBeNull();
    expect(dialogRoot()?.textContent).toContain("A Device Token is saved.");
    expect(dialogRoot()?.querySelector<HTMLInputElement>("input[type=password]")?.value).toBe("");
    prompt.mockRestore();
  });

  it("can be set from the manager's menu, and is left alone when the dialog is closed", async () => {
    const gm = fakeGm();
    ({ stop } = start(gm));
    await settle();

    await openFromMenu(gm);
    dialogButton("Close")?.click();
    await settle();
    expect(dialogHost()).toBeNull();
    expect(gm.store.has("deviceToken")).toBe(false);

    gm.answer(threeAnswer());
    await openFromMenu(gm);
    submitToken(TOKEN);
    await settle();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("ignores a token a script of the page 'pasted' by clicking Save", async () => {
    const gm = fakeGm();
    const started = startCompanion({
      gm,
      win: window as unknown as Window & WatchedWindow,
      fetch: fakeMaruMori().fetchImpl,
      serverOrigin: ORIGIN,
      shadowMode: "open",
      // A script's event is not the Learner's.
      isUserEvent: (event) => event.type !== "click",
    });
    stop = started;
    await settle();
    await openFromMenu(gm);
    submitToken(TOKEN);
    await settle();
    expect(gm.store.has("deviceToken")).toBe(false);
  });

  it("is forgotten with Clear, and the panel asks for a new one", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    expect(dialogRoot()?.textContent).toContain("A Device Token is saved.");
    // The saved token is never shown back.
    expect(dialogRoot()?.innerHTML).not.toContain(TOKEN);

    dialogButton("Clear")?.click();
    await settle();
    expect(gm.store.get("deviceToken")).toBe("");
    expect(dialogRoot()?.textContent).toContain("No Device Token is saved.");
    expect(dialogButton("Clear")).toBeUndefined();
    expect(panelText()).toContain("Companion: add your Device Token");
  });

  it("says so in the dialog when the manager would not keep it", async () => {
    const gm = fakeGm();
    gm.setValue = async () => {
      throw new GmUnavailableError("GM_setValue");
    };
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    submitToken(TOKEN);
    await settle();
    expect(dialogRoot()?.textContent).toContain("The token could not be saved");
    expect(gm.store.has("deviceToken")).toBe(false);
  });

  it("is a closed shadow root, so the page's scripts cannot reach its input, and Escape closes it", async () => {
    const gm = fakeGm();
    stop = startCompanion({ gm, win: window as unknown as Window & WatchedWindow, fetch: fakeMaruMori().fetchImpl, serverOrigin: ORIGIN });
    await settle();
    await openFromMenu(gm);
    expect(dialogHost()?.shadowRoot).toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(dialogHost()).toBeNull();
  });

  it("closes on Escape and on a click on the backdrop, but not on a click inside it", async () => {
    const gm = fakeGm();
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    dialogRoot()?.querySelector("input[type=password]")?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(dialogHost()).not.toBeNull();
    dialogHost()?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(dialogHost()).toBeNull();

    await openFromMenu(gm);
    expect(dialogHost()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(dialogHost()).toBeNull();
  });

  it("keeps the keys typed in it, and the token with them, from MaruMori's own shortcuts", async () => {
    const gm = fakeGm();
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    const heard = vi.fn();
    for (const type of ["keydown", "keyup", "keypress", "input", "paste"]) {
      document.addEventListener(type, heard);
      window.addEventListener(type, heard);
    }
    const input = dialogRoot()?.querySelector("input[type=password]");
    for (const type of ["keydown", "keyup", "keypress", "input", "paste"]) {
      input?.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    }
    dialogButton("Close")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    expect(heard).not.toHaveBeenCalled();
    for (const type of ["keydown", "keyup", "keypress", "input", "paste"]) {
      document.removeEventListener(type, heard);
      window.removeEventListener(type, heard);
    }
  });

  it("says the server refused it, and lets the Learner set another", async () => {
    const gm = fakeGm({ deviceToken: "revoked" });
    gm.answer(jsonAnswer(401, { code: "unauthorized", message: "no" }));
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toContain("Companion: your server refused the token. Set a new one.");
    expect(panelRoot()?.querySelector("button")?.textContent).toBe("Set Device Token");
  });

  it("says the server cannot be reached, without offering a token", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer({ kind: "error" });
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toBe("Companion: cannot reach your server");
  });

  it("never puts the token on MaruMori's page", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    expect(panelRoot()?.innerHTML).not.toContain(TOKEN);
  });
});

describe("a review page", () => {
  beforeEach(() => {
    goTo(REVIEW_PAGE);
  });

  const question = (options?: Parameters<typeof reviewPageHtml>[0]) => {
    document.body.innerHTML = reviewPageHtml({ text: "熱気", ...options });
  };

  it("with preloading off, shows nothing before the question is answered, and does not even read the queue", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN, preloadMinedSentences: "0" });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(host()).toBeNull();
    expect(started.maruMori.asked).toEqual([]);
    expect(gm.requests).toEqual([]);
  });

  it("shows the word's panel once the question is answered, below the Redo / Next row and above the info tabs", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN, preloadMinedSentences: "0" });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();

    question({ answered: "correct" });
    await settle();

    expect(started.maruMori.asked).toEqual([QUEUE_URL]);
    expect(new URL(gm.requests[0]?.url ?? "").searchParams.get("entSeq")).toBe("1467810");
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(host()?.nextElementSibling?.classList.contains("content_wrapper")).toBe(true);
  });

  it("moves the panel between the info area and the Redo / Next row as Meaning Story comes and goes, without moving it needlessly", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(host()?.dataset.layout).toBe("compact");

    // The info area renders: the panel goes to the top of its right column.
    const withInfo = new DOMParser().parseFromString(
      reviewPageHtml({ text: "熱気", answered: "correct", infoArea: "meaning" }),
      "text/html",
    );
    const info = withInfo.querySelector(".content-wrapper") as Element;
    (document.querySelector(".content_wrapper") as HTMLElement).append(document.importNode(info, true));
    await settle();
    const panelHost = host();
    expect(panelHost?.parentElement?.classList.contains("right_big")).toBe(true);
    expect(panelHost?.nextElementSibling?.classList.contains("story-edit-wrapper")).toBe(true);
    expect(panelHost?.dataset.layout).toBe("column");

    // Further redraws of the page leave it where it is.
    let moves = 0;
    const watcher = new MutationObserver((records) => {
      if (records.some((record) => [...record.addedNodes, ...record.removedNodes].includes(panelHost as Node))) moves++;
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    document.body.append(document.createElement("div"));
    await settle();
    watcher.disconnect();
    expect(moves).toBe(0);
    expect(host()).toBe(panelHost);

    // The Learner switches to another info tab: no Meaning Story, so back under Redo / Next.
    document.querySelector(".content-wrapper")?.replaceChildren(
      Object.assign(document.createElement("h4"), { textContent: "Related Items" }),
    );
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(host()?.dataset.layout).toBe("compact");
  });

  it("shows it for an incorrect answer too, and again for the same word asked for its reading", async () => {
    question({ answered: "incorrect" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");

    question({ asked: "Reading" });
    await settle();
    expect(host()).toBeNull();

    question({ asked: "Reading", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");
    // The queue was read once for both questions.
    expect(started.maruMori.asked).toEqual([QUEUE_URL]);
  });

  it("disappears when the next question loads, and comes back for the next answer", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).not.toBeNull();

    // The next question's word is loaded while it is on screen, and shown once it is answered.
    gm.answer(jsonAnswer(200, sentencePage([minedSentence({ text: "支給の文。", targets: [{ entSeq: 1310130, spelling: "支給" }] })])));
    question({ text: "支給" });
    await settle();
    expect(host()).toBeNull();

    question({ text: "支給", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("支給の文。");
    expect(gm.requests).toHaveLength(2);
    expect(new URL(gm.requests.at(-1)?.url ?? "").searchParams.get("entSeq")).toBe("1310130");
  });

  it("disappears when the Learner redoes the question", async () => {
    question({ answered: "incorrect" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).not.toBeNull();
    question();
    await settle();
    expect(host()).toBeNull();
  });

  it("never shows for a kanji item, and asks the server for nothing for one", async () => {
    question({ type: "Kanji", text: "食", answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(host()).toBeNull();
    // The queue is read on entering the page; no question of a kanji looks anything up in it.
    expect(started.maruMori.asked).toEqual([QUEUE_URL]);
    expect(gm.requests).toEqual([]);
  });

  it("with preloading off, never reads the queue for a kanji item either", async () => {
    question({ type: "Kanji", text: "食", answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN, preloadMinedSentences: "0" });
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(started.maruMori.asked).toEqual([]);
    expect(gm.requests).toEqual([]);
  });

  it("shows nothing for a word that is ambiguous in the queue, and for one it does not have, and never loops", async () => {
    question({ text: "はし", answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const homographs = {
      reviews: [
        { _id: "Vocabulary/1", _key: "1", id: "1", allForms: [{ text: "橋", main: true }], allKana: ["はし"], allKanji: ["橋"], currentForm: { form: "橋" } },
        { _id: "Vocabulary/2", _key: "2", id: "2", allForms: [{ text: "箸", main: true }], allKana: ["はし"], allKanji: ["箸"], currentForm: { form: "箸" } },
      ],
      success: true,
    };
    const maruMori = fakeMaruMori({ "https://api.marumori.io/session/reviews": async () => Response.json(homographs) });
    ({ stop } = start(gm, maruMori));
    await settle();
    expect(host()).toBeNull();

    question({ text: "ぞう", answered: "correct" });
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toEqual([]);
    // One read of the queue for entering the page, one more for the word it did not have: no loop.
    const reads = maruMori.asked.length;
    await settle();
    await settle();
    expect(maruMori.asked).toHaveLength(reads);
    expect(reads).toBe(2);
  });

  it("tries a queue it could not read once more a moment later, and then lets it be", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    let reads = 0;
    const maruMori = fakeMaruMori({
      "https://api.marumori.io/session/reviews": async () => (++reads === 1 ? new Response("no", { status: 503 }) : Response.json(queue)),
    });
    ({ stop } = start(gm, maruMori));
    await settle();
    expect(host()).toBeNull();
    // Nothing more is asked of MaruMori while the page is busy being the same.
    await settle();
    await settle();
    expect(reads).toBe(1);

    await vi.advanceTimersByTimeAsync(REVIEW_RETRY_MS + 10);
    await settle();
    expect(reads).toBe(2);
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("gives up on a queue that fails twice, and does not ask a third time", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    let reads = 0;
    const maruMori = fakeMaruMori({
      "https://api.marumori.io/session/reviews": async () => {
        reads++;
        return new Response("no", { status: 503 });
      },
    });
    ({ stop } = start(gm, maruMori));
    await settle();
    await vi.advanceTimersByTimeAsync(REVIEW_RETRY_MS + 10);
    await settle();
    await vi.advanceTimersByTimeAsync(REVIEW_RETRY_MS * 3);
    await settle();
    expect(reads).toBe(2);
    expect(host()).toBeNull();
  });

  it("shows nothing when the queue cannot be read", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    const maruMori = fakeMaruMori({ "https://api.marumori.io/session/reviews": async () => new Response("no", { status: 401 }) });
    ({ stop } = start(gm, maruMori));
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toEqual([]);
  });

  it("can be set to show before the answer, from the settings dialog", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).toBeNull();

    await openFromMenu(gm);
    expect(checkbox("Show the panel before answering")?.checked).toBe(false);
    change(checkbox("Show the panel before answering"), true);
    await settle();
    expect(gm.store.get("showBeforeAnswer")).toBe("1");
    expect(sentenceText()).toBe("三番目の食べる文。");
    // Before answering there is no Redo / Next row: the panel goes under the question.
    expect(host()?.previousElementSibling?.id).toBe("question");

    question({ answered: "correct" });
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);

    // (The test's page was rewritten under the dialog, which was taken away with it: it is opened again.)
    await openFromMenu(gm);
    change(checkbox("Show the panel before answering"), false);
    await settle();
    expect(gm.store.get("showBeforeAnswer")).toBe("");
    expect(host()).not.toBeNull();
    question();
    await settle();
    expect(host()).toBeNull();
  });

  it("remembers the choice to show before answering", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN, showBeforeAnswer: "1" });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("is put back when MaruMori redraws the question without it", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    question({ answered: "correct" });
    expect(host()).toBeNull();
    await settle();
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(gm.requests).toHaveLength(1);
  });

  it("goes with the review page, and stops watching it", async () => {
    question({ answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).not.toBeNull();

    goTo("https://marumori.io/study-lists/reviews/results");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(host()).toBeNull();
    question({ text: "支給", answered: "correct" });
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toHaveLength(1);
  });
});

describe("preloading on a review", () => {
  beforeEach(() => {
    goTo(REVIEW_PAGE);
  });

  const question = (options?: Parameters<typeof reviewPageHtml>[0]) => {
    document.body.innerHTML = reviewPageHtml({ text: "熱気", ...options });
  };
  const ENT_SEQ = "1467810";
  const sentences = [
    minedSentence({ id: "s2", text: "熱気の文。", hasSnapshot: true }),
    minedSentence({ id: "s1", text: "古い熱気の文。" }),
  ];
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
  };

  /** The Companion on a review, with a fake API (which counts what it is asked) and fake blob URLs. */
  function setup(options: { api?: FakeApi; store?: Record<string, string>; now?: () => number } = {}) {
    const api = options.api ?? fakeApi({ sentences: { status: "ok", sentences, total: 2 }, snapshot: bytes(1, 2, 3) });
    const blobUrls = fakeBlobUrls();
    const gm = fakeGm({ deviceToken: TOKEN, ...options.store });
    const maruMori = fakeMaruMori();
    stop = startCompanion({
      gm,
      win: window as unknown as Window & WatchedWindow,
      fetch: maruMori.fetchImpl,
      serverOrigin: ORIGIN,
      api,
      blobUrls,
      shadowMode: "open",
      isUserEvent: () => true,
      ...(options.now ? { now: options.now } : {}),
    });
    return { api, blobUrls, gm, maruMori };
  }
  const listed = (api: FakeApi) => api.listMinedSentences.mock.calls.map(([entSeq]) => String(entSeq));

  it("reads MaruMori's review queue as soon as the review page is entered, before any question", async () => {
    document.body.innerHTML = "";
    const { api, maruMori } = setup();
    await settle();
    expect(maruMori.asked).toEqual([QUEUE_URL]);
    expect(listed(api)).toEqual([]);
  });

  it("loads the word's sentences and first Snapshot when a vocabulary question appears, and draws from them when it is answered", async () => {
    question();
    const { api, blobUrls, maruMori } = setup();
    await settle();
    // Nothing is shown yet.
    expect(host()).toBeNull();
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot.mock.calls.map(([id]) => id)).toEqual(["s2"]);
    expect(maruMori.asked).toEqual([QUEUE_URL]);
    expect(blobUrls.made).toEqual([]);

    question({ answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(panelRoot()?.querySelector<HTMLImageElement>(".thumb img")?.src).toBe(blobUrls.made[0]);
    // No new request for the list or the Snapshot, and the queue was read once.
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
    expect(maruMori.asked).toEqual([QUEUE_URL]);
  });

  it("loads nothing for a kanji question", async () => {
    question({ type: "Kanji", text: "食" });
    const { api, maruMori } = setup();
    await settle();
    question({ type: "Kanji", text: "食", answered: "correct" });
    await settle();
    expect(listed(api)).toEqual([]);
    expect(api.snapshot).not.toHaveBeenCalled();
    expect(host()).toBeNull();
    expect(maruMori.asked).toEqual([QUEUE_URL]);
  });

  it("loads a word asked twice (its meaning, then its reading) once, and gives every blob URL back exactly once", async () => {
    question();
    const { api, blobUrls } = setup();
    await settle();
    question({ answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(blobUrls.live.size).toBe(1);

    question({ asked: "Reading" });
    await settle();
    expect(host()).toBeNull();
    // The panel went with the question, and took its URL with it: the cache holds bytes only.
    expect(blobUrls.live.size).toBe(0);
    question({ asked: "Reading", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
    expect(blobUrls.made).toHaveLength(2);
    expect(blobUrls.live.size).toBe(1);

    stop?.();
    stop = undefined;
    expect(blobUrls.live.size).toBe(0);
    expect(new Set(blobUrls.revoked).size).toBe(blobUrls.revoked.length);
    expect(blobUrls.revoked).toHaveLength(2);
  });

  it("does not look ahead: only the question on screen is loaded", async () => {
    question();
    const { api } = setup();
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ]);
  });

  it("uses a preload that is still running when the question is answered, never a second one, and shows the loading skeleton meanwhile", async () => {
    question();
    const api = fakeApi({ snapshot: bytes(1, 2, 3) });
    const list = deferred<Awaited<ReturnType<FakeApi["listMinedSentences"]>>>();
    api.listMinedSentences.mockImplementationOnce(() => list.promise);
    const { blobUrls } = setup({ api });
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ]);

    question({ answered: "correct" });
    await settle();
    expect(panelRoot()?.querySelector(".loading")).not.toBeNull();
    expect(listed(api)).toEqual([ENT_SEQ]);

    list.resolve({ status: "ok", sentences, total: 2 });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
    expect(blobUrls.made).toHaveLength(1);
  });

  it("draws the text while the preloaded Snapshot is still on its way", async () => {
    question();
    const api = fakeApi({ sentences: { status: "ok", sentences, total: 2 } });
    const snapshot = deferred<Awaited<ReturnType<FakeApi["snapshot"]>>>();
    api.snapshot.mockImplementationOnce(() => snapshot.promise);
    const { blobUrls } = setup({ api });
    await settle();
    question({ answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(panelRoot()?.querySelector(".thumb-skeleton")).not.toBeNull();

    snapshot.resolve(bytes(9));
    await settle();
    expect(panelRoot()?.querySelector(".thumb img")).not.toBeNull();
    expect(api.snapshot).toHaveBeenCalledTimes(1);
    expect(blobUrls.made).toHaveLength(1);
  });

  it("is silent when the preload fails, and asks once more, the normal way, after the answer", async () => {
    question();
    const api = fakeApi({ sentences: { status: "ok", sentences, total: 2 }, snapshot: bytes(1) });
    api.listMinedSentences.mockResolvedValueOnce({ status: "unreachable" });
    setup({ api });
    await settle();
    expect(host()).toBeNull();
    expect(document.body.textContent).not.toContain("Companion:");
    expect(listed(api)).toHaveLength(1);

    question({ answered: "correct" });
    await settle();
    expect(listed(api)).toHaveLength(2);
    expect(sentenceText()).toBe("熱気の文。");
  });

  it("shows the error only after that one more try fails too", async () => {
    question();
    const api = fakeApi({ sentences: { status: "unreachable" } });
    setup({ api });
    await settle();
    expect(host()).toBeNull();
    question({ answered: "correct" });
    await settle();
    expect(listed(api)).toHaveLength(2);
    expect(panelText()).toBe("Companion: cannot reach your server");
    // And that is all: the panel does not go on asking.
    await settle();
    await settle();
    expect(listed(api)).toHaveLength(2);
  });

  it("does not hold the text back for a Snapshot that failed to preload, and fetches it again the normal way", async () => {
    question();
    const api = fakeApi({ sentences: { status: "ok", sentences, total: 2 }, snapshot: bytes(1) });
    api.snapshot.mockResolvedValueOnce({ status: "unreachable" });
    const { blobUrls } = setup({ api });
    await settle();
    question({ answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(listed(api)).toHaveLength(1);
    expect(panelRoot()?.querySelector(".thumb img")?.getAttribute("src")).toBe(blobUrls.made[0]);
  });

  it.each([
    ["just under ten minutes", PRELOAD_FRESH_MS - 1, 1],
    ["ten minutes", PRELOAD_FRESH_MS, 2],
  ])("loads a word again only once its sentences are old enough (%s: %i ms)", async (_name, age, loads) => {
    question();
    let now = 1_000;
    const { api } = setup({ now: () => now });
    await settle();
    question({ answered: "correct" });
    await settle();
    expect(listed(api)).toHaveLength(1);

    // The same word, asked another way, a while later.
    now += age;
    question({ asked: "Reading" });
    await settle();
    expect(listed(api)).toHaveLength(loads);
    question({ asked: "Reading", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(listed(api)).toHaveLength(loads);
  });

  it("loads a word afresh when one of its sentences was deleted", async () => {
    question();
    const { api } = setup();
    await settle();
    question({ answered: "correct" });
    await settle();
    [...(panelRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Delete")?.click();
    panelRoot()?.querySelector<HTMLButtonElement>(".confirm button.solid")?.click();
    await settle();
    expect(api.deleteMinedSentence).toHaveBeenCalledWith("s2");

    question({ asked: "Reading" });
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ, ENT_SEQ]);
  });

  it("forgets everything when the Learner leaves the review page", async () => {
    question();
    const { api, maruMori } = setup();
    await settle();
    question({ answered: "correct" });
    await settle();
    expect(listed(api)).toHaveLength(1);

    goTo("https://marumori.io/study-lists/reviews/results");
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    expect(host()).toBeNull();
    document.body.innerHTML = "";
    goTo(REVIEW_PAGE);
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    question();
    await settle();
    expect(listed(api)).toHaveLength(2);
    expect(maruMori.asked).toEqual([QUEUE_URL, QUEUE_URL]);
  });

  describe("a question that comes back to the screen", () => {
    const answerIt = async (answered: "correct" | "incorrect" = "incorrect") => {
      question({ answered });
      await settle();
    };

    it("after a wrong answer retried, is drawn from the cache again without asking the server", async () => {
      question();
      const { api } = setup();
      await settle();
      await answerIt();
      question();
      await settle();
      expect(host()).toBeNull();
      await answerIt("correct");
      expect(sentenceText()).toBe("熱気の文。");
      expect(listed(api)).toHaveLength(1);
      expect(api.snapshot).toHaveBeenCalledTimes(1);
    });

    it("is preloaded again when the first preload failed", async () => {
      question();
      const api = fakeApi({ sentences: { status: "ok", sentences, total: 2 }, snapshot: bytes(1) });
      api.listMinedSentences.mockResolvedValueOnce({ status: "unreachable" });
      setup({ api });
      await settle();
      await answerIt();
      // The answer asked the normal way (a second call) and the retry of the question is a third.
      expect(listed(api)).toHaveLength(2);
      question();
      await settle();
      expect(listed(api)).toHaveLength(3);
      expect(host()).toBeNull();
      await answerIt("correct");
      expect(listed(api)).toHaveLength(3);
      expect(sentenceText()).toBe("熱気の文。");
    });

    it("is preloaded again once its sentences went stale", async () => {
      question();
      let now = 1_000;
      const { api } = setup({ now: () => now });
      await settle();
      await answerIt();
      now += PRELOAD_FRESH_MS + 1;
      question();
      await settle();
      expect(listed(api)).toHaveLength(2);
    });

    it("is preloaded again after one of the word's sentences was deleted", async () => {
      question();
      const { api } = setup();
      await settle();
      await answerIt("correct");
      [...(panelRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Delete")?.click();
      panelRoot()?.querySelector<HTMLButtonElement>(".confirm button.solid")?.click();
      await settle();
      expect(api.deleteMinedSentence).toHaveBeenCalledTimes(1);
      question();
      await settle();
      expect(listed(api)).toHaveLength(2);
    });

    it("is preloaded again after another question was on screen in between", async () => {
      question();
      const api = fakeApi({ sentences: { status: "ok", sentences, total: 2 }, snapshot: bytes(1) });
      api.listMinedSentences.mockResolvedValueOnce({ status: "unreachable" });
      setup({ api });
      await settle();
      expect(listed(api)).toHaveLength(1);
      question({ text: "支給" });
      await settle();
      question();
      await settle();
      expect(listed(api)).toEqual([ENT_SEQ, "1310130", ENT_SEQ]);
    });

    it("is still preloaded only once however often the page changes while it is on screen", async () => {
      question();
      const { api } = setup();
      await settle();
      document.body.append(document.createElement("div"));
      await settle();
      document.body.append(document.createElement("div"));
      await settle();
      expect(listed(api)).toHaveLength(1);
    });
  });

  /**
   * The Learner answers in place, as MaruMori's app does it: the answer input becomes disabled
   * and the Redo / Next row and the info area are drawn, in one synchronous step.
   */
  const answerInPlace = (infoArea?: "meaning") => {
    const answered = new DOMParser().parseFromString(
      reviewPageHtml({ text: "熱気", answered: "correct", ...(infoArea ? { infoArea } : {}) }),
      "text/html",
    );
    const rows = [...answered.querySelectorAll(".page_wrapper > .btns, .page_wrapper > .content_wrapper")];
    const page = document.querySelector(".page_wrapper") as Element;
    (document.querySelector("input.pan_input") as HTMLInputElement).disabled = true;
    page.append(...rows.map((row) => document.importNode(row, true)));
  };

  it("places the panel in the info area in the very frame the Learner answers: no debounce, no compact card first", async () => {
    question();
    const { api } = setup();
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(host()).toBeNull();

    answerInPlace("meaning");
    // Only microtasks run: not even the shortest debounce has passed.
    await vi.advanceTimersByTimeAsync(0);
    const panelHost = host();
    expect(panelHost?.isConnected).toBe(true);
    expect(panelHost?.parentElement?.classList.contains("right_big")).toBe(true);
    expect(panelHost?.nextElementSibling?.classList.contains("story-edit-wrapper")).toBe(true);
    expect(panelHost?.dataset.layout).toBe("column");
    expect(sentenceText()).toBe("熱気の文。");
    // The debounced look at the page that follows finds it in place and moves nothing.
    await settle();
    expect(host()).toBe(panelHost);
    expect(panelHost?.dataset.layout).toBe("column");
  });

  it("does not place the panel early when the input is disabled but the info area is not drawn yet", async () => {
    question();
    const { api } = setup();
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ]);

    // The Redo / Next row is there, but no Meaning Story: placing now would put the panel under
    // Redo / Next, only to move it into the info area a moment later.
    answerInPlace();
    await vi.advanceTimersByTimeAsync(0);
    expect(host()).toBeNull();

    // The usual debounced look at the page then applies, as before.
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(host()?.dataset.layout).toBe("compact");
  });

  it("does nothing before the answer with the setting off: the queue and the sentences wait for the answer, as before", async () => {
    question();
    const { api, maruMori } = setup({ store: { preloadMinedSentences: "0" } });
    await settle();
    expect(maruMori.asked).toEqual([]);
    expect(listed(api)).toEqual([]);
    expect(host()).toBeNull();

    question({ answered: "correct" });
    await settle();
    expect(maruMori.asked).toEqual([QUEUE_URL]);
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
    expect(sentenceText()).toBe("熱気の文。");
  });

  it.each(["0", "1"])("has no effect while the panel shows before answering (setting %s)", async (preload) => {
    question();
    const { api, maruMori } = setup({ store: { showBeforeAnswer: "1", preloadMinedSentences: preload } });
    await settle();
    expect(sentenceText()).toBe("熱気の文。");
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(maruMori.asked).toEqual([QUEUE_URL]);

    question({ answered: "correct" });
    await settle();
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(api.snapshot).toHaveBeenCalledTimes(1);
  });

  it("is turned on and off from the settings dialog, and the question on screen is loaded the moment it goes on", async () => {
    question();
    const { api, gm } = setup({ store: { preloadMinedSentences: "0" } });
    await settle();
    await openFromMenu(gm);
    expect(checkbox("Preload Mined Sentences")?.checked).toBe(false);

    change(checkbox("Preload Mined Sentences"), true);
    await settle();
    expect(gm.store.get("preloadMinedSentences")).toBe("1");
    expect(listed(api)).toEqual([ENT_SEQ]);
    expect(host()).toBeNull();

    change(checkbox("Preload Mined Sentences"), false);
    await settle();
    expect(gm.store.get("preloadMinedSentences")).toBe("0");
  });
});

describe("values stored by an earlier version", () => {
  it("carry over unchanged: the token, the language and showing before answering, with preloading on by default", async () => {
    goTo(REVIEW_PAGE);
    document.body.innerHTML = reviewPageHtml({ text: "熱気" });
    const gm = fakeGm({ deviceToken: TOKEN, language: "en", showBeforeAnswer: "1" });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    // Showing before answering still works as it did.
    expect(sentenceText()).toBe("三番目の食べる文。");

    await openFromMenu(gm);
    expect(radio("English")?.checked).toBe(true);
    expect(checkbox("Show the panel before answering")?.checked).toBe(true);
    expect(checkbox("Preload Mined Sentences")?.checked).toBe(true);
    expect(dialogRoot()?.textContent).toContain("A Device Token is saved.");
    expect(Object.fromEntries(gm.store)).toEqual({ deviceToken: TOKEN, language: "en", showBeforeAnswer: "1" });
  });

  it("keep the language they were left in", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN, language: "ja-furigana" });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    expect(radio("日本語（ふりがな）")?.checked).toBe(true);
    expect(gm.store.get("language")).toBe("ja-furigana");
  });
});

describe("watching the page", () => {
  it("looks at a page that never goes quiet at the latest after the maximum wait", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    host()?.remove();

    // Something on the page changes every 30 ms, so the debounce alone would never fire.
    const ticker = setInterval(() => document.querySelector(".stats_wrapper, .vocab-card")?.append(document.createElement("i")), 30);
    await vi.advanceTimersByTimeAsync(OBSERVE_MAX_WAIT_MS + 10);
    clearInterval(ticker);
    expect(host()).not.toBeNull();
  });

  it("is not woken by changes to the page's attributes or text on a word page", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    const timers = vi.getTimerCount();
    document.body.setAttribute("data-x", "1");
    const heading = document.querySelector("h3")?.firstChild as Text;
    heading.data = "Changed in place";
    await Promise.resolve();
    await Promise.resolve();
    // Nothing was scheduled: no look at the page was asked for.
    expect(vi.getTimerCount()).toBe(timers);

    document.body.append(document.createElement("div"));
    await Promise.resolve();
    await Promise.resolve();
    expect(vi.getTimerCount()).toBeGreaterThan(timers);
  });
});

describe("the panel's layout", () => {
  it("is the full card on a word page, and the compact one under a review's answer", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.dataset.layout).toBe("full");

    goTo(REVIEW_PAGE);
    document.body.innerHTML = reviewPageHtml({ text: "熱気", answered: "correct" });
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();
    expect(host()?.dataset.layout).toBe("compact");

    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
    await settle();
    expect(host()?.dataset.layout).toBe("full");
  });

  it("is the column layout in a review's info area, before Meaning Story", async () => {
    goTo(REVIEW_PAGE);
    document.body.innerHTML = reviewPageHtml({ text: "熱気", answered: "correct", infoArea: "meaning" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.dataset.layout).toBe("column");
    expect(host()?.nextElementSibling?.classList.contains("story-edit-wrapper")).toBe(true);
    expect(host()?.parentElement?.classList.contains("right_big")).toBe(true);
  });

  it("is never the compact card while the panel is in a review's info area, not even for a moment", async () => {
    goTo(REVIEW_PAGE);
    document.body.innerHTML = reviewPageHtml({ text: "熱気", answered: "correct", infoArea: "meaning" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    // Every layout the panel has while it is on the page, as the page would have drawn it.
    const seen: string[] = [];
    const record = () => {
      const panelHost = host();
      if (panelHost?.isConnected) seen.push(panelHost.dataset.layout ?? "none");
    };
    const watch = new MutationObserver(record);
    watch.observe(document, { attributes: true, attributeFilter: ["data-layout"], childList: true, subtree: true });
    try {
      ({ stop } = start(gm));
      await settle();
      await vi.advanceTimersByTimeAsync(WATCH_INTERVAL_MS);
      await settle();
    } finally {
      watch.disconnect();
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(["column"]));
  });
});

describe("the Interface Language", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("is English until the Learner chooses, and the manager's menu has the one entry that opens the settings", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("Mined Sentences");
    expect(gm.menu.map((entry) => entry.name)).toEqual([SETTINGS_ENTRY]);
    // It is made once, whatever happens to the settings after.
    await openFromMenu(gm);
    change(radio("日本語"), true);
    await settle();
    expect(gm.menu).toHaveLength(1);
  });

  it("changes live and is kept, from the dialog, in the dialog itself and in the panel", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    expect(radio("English")?.checked).toBe(true);
    expect(dialogRoot()?.querySelector("h2")?.textContent).toBe("Companion settings");

    change(radio("日本語"), true);
    await settle();
    expect(gm.store.get("language")).toBe("ja");
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("採集した文");
    expect(dialogRoot()?.querySelector("h2")?.textContent).toBe("コンパニオンの設定");
    expect(radio("日本語")?.checked).toBe(true);

    change(radio("日本語（ふりがな）"), true);
    await settle();
    expect(gm.store.get("language")).toBe("ja-furigana");
    expect(panelRoot()?.querySelector("h3 rt")?.textContent).toBe("さいしゅう");
    expect(dialogRoot()?.querySelector("h2 rt")?.textContent).toBe("せってい");

    change(radio("English"), true);
    await settle();
    expect(gm.store.get("language")).toBe("en");
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("Mined Sentences");
    expect(dialogRoot()?.querySelector("h2")?.textContent).toBe("Companion settings");
  });

  it("keeps what was typed in the token field when the language changes", async () => {
    const gm = fakeGm();
    ({ stop } = start(gm));
    await settle();
    await openFromMenu(gm);
    const field = dialogRoot()?.querySelector<HTMLInputElement>("input[type=password]");
    if (!field) throw new Error("no field");
    field.value = "half-typed";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    change(radio("日本語"), true);
    expect(dialogRoot()?.querySelector<HTMLInputElement>("input[type=password]")?.value).toBe("half-typed");
  });

  it("speaks the language it was left in, in the menu and in the panel", async () => {
    const gm = fakeGm({ deviceToken: TOKEN, language: "ja" });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("採集した文");
    expect(gm.menu.map((entry) => entry.name)).toEqual(["コンパニオンの設定…"]);
  });
});

describe("robustness", () => {
  it("keeps whatever goes wrong out of the page", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const api = {
      listMinedSentences: vi.fn(async () => Promise.reject(new Error("boom"))),
      snapshot: vi.fn(),
      voiceClip: vi.fn(),
      deleteMinedSentence: vi.fn(),
    };
    stop = startCompanion({
      gm,
      win: window as unknown as Window & WatchedWindow,
      fetch: fakeMaruMori().fetchImpl,
      serverOrigin: ORIGIN,
      api,
      shadowMode: "open",
    });
    await settle();
    expect(api.listMinedSentences).toHaveBeenCalled();
    expect(panelText()).toBe("Companion: could not load Mined Sentences");
    expect(unhandled).not.toHaveBeenCalled();
    process.off("unhandledRejection", unhandled);
  });

  it("does nothing at all on pages that are not word or review pages", async () => {
    goTo("https://marumori.io/dashboard");
    document.body.innerHTML = wordPageHtml() + reviewPageHtml({ answered: true });
    const gm = fakeGm({ deviceToken: TOKEN });
    const started = start(gm);
    ({ stop } = started);
    await settle();
    document.body.append(document.createElement("div"));
    await settle();
    expect(host()).toBeNull();
    expect(started.maruMori.asked).toEqual([]);
    expect(gm.requests).toEqual([]);
  });
});

describe("stopping", () => {
  it("removes the panel and stops watching", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    await settle();
    started.stop();
    expect(host()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
