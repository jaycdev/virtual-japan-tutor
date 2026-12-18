import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_ID } from "./panel.ts";
import { OBSERVE_DEBOUNCE_MS, OBSERVE_MAX_WAIT_MS, REVIEW_RETRY_MS, startCompanion } from "./runtime.ts";
import { TOKEN_DIALOG_ID } from "./tokenDialog.ts";
import taberu from "./test/fixtures/taberu.__data.json";
import queue from "./test/fixtures/reviews.queue.json";
import { GmUnavailableError } from "./gm.ts";
import { fakeGm, jsonAnswer, type FakeGm } from "./test/fakeGm.ts";
import { reviewPageHtml, wordPageHtml } from "./test/marumoriDom.ts";
import { minedSentence, sentencePage } from "./test/sentences.ts";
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

describe("the Device Token", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  const dialogRoot = () => document.getElementById(TOKEN_DIALOG_ID)?.shadowRoot ?? null;
  const submitToken = (value: string) => {
    const input = dialogRoot()?.querySelector("input");
    if (!input) throw new Error("no token dialog");
    input.value = value;
    dialogRoot()?.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
  };

  it("asks for it in the panel's own dialog when there is none, never with window.prompt, and shows the sentences once it is pasted", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt");
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toContain("Companion: add your Device Token");
    expect(gm.requests).toEqual([]);

    gm.answer(threeAnswer());
    [...(panelRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Set Device Token")?.click();
    expect(dialogRoot()?.querySelector("input")?.type).toBe("password");
    expect(dialogRoot()?.textContent).toContain("Paste the Device Token you made in Settings > Connected devices.");
    submitToken(`  ${TOKEN}  `);
    await settle();

    expect(prompt).not.toHaveBeenCalled();
    expect(document.getElementById(TOKEN_DIALOG_ID)).toBeNull();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(gm.requests[0]?.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    prompt.mockRestore();
  });

  it("can be set from the manager's menu, and is left alone when the dialog is cancelled", async () => {
    const gm = fakeGm();
    ({ stop } = start(gm));
    await settle();

    gm.menu.find((entry) => entry.name === "Set Device Token")?.onClick();
    await settle();
    dialogRoot()?.querySelector<HTMLButtonElement>("button[type=button]")?.click();
    await settle();
    expect(document.getElementById(TOKEN_DIALOG_ID)).toBeNull();
    expect(gm.store.has("deviceToken")).toBe(false);

    gm.answer(threeAnswer());
    gm.menu.find((entry) => entry.name === "Set Device Token")?.onClick();
    await settle();
    submitToken(TOKEN);
    await settle();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
  });

  it("is a closed shadow root, so the page's scripts cannot reach its input, and Escape closes it", async () => {
    const gm = fakeGm();
    stop = startCompanion({ gm, win: window as unknown as Window & WatchedWindow, fetch: fakeMaruMori().fetchImpl, serverOrigin: ORIGIN });
    await settle();
    gm.menu.find((entry) => entry.name === "Set Device Token")?.onClick();
    await settle();
    expect(document.getElementById(TOKEN_DIALOG_ID)?.shadowRoot).toBeNull();
    // A page script that listens for typing at the document hears nothing from inside the dialog.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(document.getElementById(TOKEN_DIALOG_ID)).toBeNull();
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

  it("shows nothing before the question is answered, and does not even read the queue", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN });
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
    const gm = fakeGm({ deviceToken: TOKEN });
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

    question({ text: "支給" });
    await settle();
    expect(host()).toBeNull();

    gm.answer(jsonAnswer(200, sentencePage([minedSentence({ text: "支給の文。", targets: [{ entSeq: 1310130, spelling: "支給" }] })])));
    question({ text: "支給", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("支給の文。");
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

  it("never shows for a kanji item, and never reads the queue for one", async () => {
    question({ type: "Kanji", text: "食", answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(host()).toBeNull();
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

  it("can be set to show before the answer, from the manager's one menu entry that shows its state", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).toBeNull();

    const entry = () => gm.menu.find((e) => e.name.startsWith("Reviews: panel before answering"));
    expect(entry()?.name).toBe("Reviews: panel before answering (off, click to switch)");
    entry()?.onClick();
    await settle();
    expect(gm.store.get("showBeforeAnswer")).toBe("1");
    expect(entry()?.name).toBe("Reviews: panel before answering (on, click to switch)");
    expect(gm.menu.filter((e) => e.name.startsWith("Reviews:"))).toHaveLength(1);
    expect(sentenceText()).toBe("三番目の食べる文。");
    // Before answering there is no Redo / Next row: the panel goes under the question.
    expect(host()?.previousElementSibling?.id).toBe("question");

    question({ answered: "correct" });
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);

    entry()?.onClick();
    await settle();
    expect(gm.store.get("showBeforeAnswer")).toBe("");
    expect(entry()?.name).toBe("Reviews: panel before answering (off, click to switch)");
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
});

describe("the Interface Language", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("is English until the Learner chooses, with one menu command for each language", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("Mined Sentences");
    expect(gm.menu.map((entry) => entry.name)).toEqual([
      "Set Device Token",
      "Interface Language: English",
      "Interface Language: 日本語",
      "Interface Language: 日本語（ふりがな）",
      "Reviews: panel before answering (off, click to switch)",
    ]);
  });

  it("changes live and is kept, from the menu, and the menu itself changes language with it", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();

    gm.menu.find((entry) => entry.name === "Interface Language: 日本語")?.onClick();
    await settle();
    expect(gm.store.get("language")).toBe("ja");
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("採集した文");
    // The old entries were taken away and made again in Japanese: no duplicates.
    expect(gm.menu.map((entry) => entry.name)).toEqual([
      "デバイストークンを設定",
      "表示言語：English",
      "表示言語：日本語",
      "表示言語：日本語（ふりがな）",
      "復習：答える前のパネル（オフ、クリックで切り替え）",
    ]);

    gm.menu.find((entry) => entry.name === "表示言語：日本語（ふりがな）")?.onClick();
    await settle();
    expect(gm.store.get("language")).toBe("ja-furigana");
    expect(panelRoot()?.querySelector("h3 rt")?.textContent).toBe("さいしゅう");
    expect(gm.menu).toHaveLength(5);

    gm.menu.find((entry) => entry.name.endsWith("English"))?.onClick();
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("Mined Sentences");
    expect(gm.menu[0]?.name).toBe("Set Device Token");
  });

  it("keeps the entries it has when the manager cannot take them away, rather than listing them twice", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.canUnregister = false;
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    gm.menu.find((entry) => entry.name === "Interface Language: 日本語")?.onClick();
    await settle();
    expect(gm.store.get("language")).toBe("ja");
    expect(gm.menu).toHaveLength(5);
    expect(gm.menu[0]?.name).toBe("Set Device Token");
  });

  it("speaks the language it was left in, in the menu and in the panel", async () => {
    const gm = fakeGm({ deviceToken: TOKEN, language: "ja" });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("採集した文");
    expect(gm.menu[0]?.name).toBe("デバイストークンを設定");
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
