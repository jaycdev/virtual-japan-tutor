import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_ID } from "./panel.ts";
import { OBSERVE_DEBOUNCE_MS, startCompanion } from "./runtime.ts";
import taberu from "./test/fixtures/taberu.__data.json";
import queue from "./test/fixtures/reviews.queue.json";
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
    expect(gm.requests[0]?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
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

describe("the Device Token", () => {
  beforeEach(() => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
  });

  it("asks for it from the panel when there is none, and shows the sentences once it is pasted", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(`  ${TOKEN}  `);
    ({ stop } = start(gm));
    await settle();
    expect(panelText()).toContain("Companion: add your Device Token");
    expect(gm.requests).toEqual([]);

    gm.answer(threeAnswer());
    [...(panelRoot()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Set Device Token")?.click();
    await settle();

    expect(prompt).toHaveBeenCalledWith("Paste the Device Token you made in Settings > Connected devices.", "");
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(gm.requests[0]?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
    prompt.mockRestore();
  });

  it("can be set from the manager's menu, and is left alone when the prompt is cancelled", async () => {
    const gm = fakeGm();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    ({ stop } = start(gm));
    await settle();

    const set = gm.menu.find((entry) => entry.name === "Set Device Token");
    set?.onClick();
    await settle();
    expect(gm.store.has("deviceToken")).toBe(false);

    prompt.mockReturnValue(TOKEN);
    gm.answer(threeAnswer());
    set?.onClick();
    await settle();
    expect(gm.store.get("deviceToken")).toBe(TOKEN);
    expect(sentenceText()).toBe("三番目の食べる文。");
    prompt.mockRestore();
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
    document.body.innerHTML = reviewPageHtml(options);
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
    expect(new URL(gm.requests[0]?.url ?? "").searchParams.get("entSeq")).toBe("1358280");
    expect(sentenceText()).toBe("三番目の食べる文。");
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);
    expect(host()?.nextElementSibling?.classList.contains("content_wrapper")).toBe(true);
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

    question({ text: "ありがとう" });
    await settle();
    expect(host()).toBeNull();

    gm.answer(jsonAnswer(200, sentencePage([minedSentence({ text: "ありがとうの文。", targets: [{ entSeq: 1000003, spelling: "ありがとう" }] })])));
    question({ text: "ありがとう", answered: "correct" });
    await settle();
    expect(sentenceText()).toBe("ありがとうの文。");
    expect(new URL(gm.requests.at(-1)?.url ?? "").searchParams.get("entSeq")).toBe("1000003");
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

  it("shows nothing for a word that is ambiguous in the queue, and for one it does not have", async () => {
    question({ text: "はし", answered: "correct" });
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    const started = start(gm);
    ({ stop } = started);
    await settle();
    expect(host()).toBeNull();

    question({ text: "ぞう", answered: "correct" });
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toEqual([]);
    // One read of the queue for entering the page, one more for the word it did not have: no loop.
    const reads = started.maruMori.asked.length;
    await settle();
    await settle();
    expect(started.maruMori.asked).toHaveLength(reads);
    expect(reads).toBe(2);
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

  it("can be set to show before the answer, from the manager's menu, and back", async () => {
    question();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()).toBeNull();

    gm.menu.find((entry) => entry.name === "Reviews: show the panel before answering")?.onClick();
    await settle();
    expect(gm.store.get("showBeforeAnswer")).toBe("1");
    expect(sentenceText()).toBe("三番目の食べる文。");
    // Before answering there is no Redo / Next row: the panel goes under the question.
    expect(host()?.previousElementSibling?.id).toBe("question");

    question({ answered: "correct" });
    await settle();
    expect(host()?.previousElementSibling?.classList.contains("btns")).toBe(true);

    gm.menu.find((entry) => entry.name === "Reviews: show the panel only after answering")?.onClick();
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
    question({ text: "ありがとう", answered: "correct" });
    await settle();
    expect(host()).toBeNull();
    expect(gm.requests).toHaveLength(1);
  });
});

describe("the theme", () => {
  it("follows MaruMori's light and dark theme, live", async () => {
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.dataset.theme).toBe("light");

    document.documentElement.classList.add("dark-theme");
    await settle();
    expect(host()?.dataset.theme).toBe("dark");

    document.documentElement.classList.remove("dark-theme");
    await settle();
    expect(host()?.dataset.theme).toBe("light");
  });

  it("starts in dark when MaruMori is dark", async () => {
    document.documentElement.classList.add("dark-theme");
    goTo(TABERU_PAGE);
    document.body.innerHTML = wordPageHtml();
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();
    expect(host()?.dataset.theme).toBe("dark");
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
      "Reviews: show the panel before answering",
      "Reviews: show the panel only after answering",
    ]);
  });

  it("changes live and is kept, from the menu", async () => {
    const gm = fakeGm({ deviceToken: TOKEN });
    gm.answer(threeAnswer());
    ({ stop } = start(gm));
    await settle();

    gm.menu.find((entry) => entry.name === "Interface Language: 日本語")?.onClick();
    await settle();
    expect(gm.store.get("language")).toBe("ja");
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("採集した文");

    gm.menu.find((entry) => entry.name === "Interface Language: 日本語（ふりがな）")?.onClick();
    await settle();
    expect(gm.store.get("language")).toBe("ja-furigana");
    expect(panelRoot()?.querySelector("h3 rt")?.textContent).toBe("さいしゅう");

    gm.menu.find((entry) => entry.name === "Interface Language: English")?.onClick();
    await settle();
    expect(panelRoot()?.querySelector("h3")?.textContent).toBe("Mined Sentences");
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
