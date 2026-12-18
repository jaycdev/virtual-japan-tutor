// The web Story reader (issue #77), driven through the DOM the way a Learner
// drives it: hover and focus for the Lookup, click and Enter for the menu, the
// arrow keys for sentences, and a real selection for the copy. The network is a
// stateful fake of the API; the reader itself is the real component.
import { createApiClient, type ApiClient, type MinedSentence, type Story } from "@vjt/api-client";
import { InterfaceLanguageProvider, useStory, type InterfaceLanguage } from "@vjt/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router";

import { storyTextSizeStore } from "../storysize/index.ts";
import type { StoryTextSize } from "../storysize/store.ts";
import { StoryReader } from "./StoryReader.tsx";

// Radix popper and dialog measure through ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  storyTextSizeStore.setSize("M");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SCHOOL_ENTRY = {
  entSeq: 990101,
  found: true,
  headword: "学校",
  reading: "がっこう",
  jlptLevel: "N5",
  senses: [
    { glosses: ["school"], partsOfSpeech: ["n"] },
    { glosses: ["colloquial reading", "architectural sense"], partsOfSpeech: [] },
  ],
  kanjiForms: ["学校"],
  readings: ["がっこう"],
  pitch: { reading: "がっこう", moraCount: 4, accentPosition: 3, heiban: false, downstepAfterMora: 3 },
  srsLevel: 4,
  mastery: 0.44,
  kanji: [],
};

// The entry of 頃 itself, which sits inside この頃 (issue #97): its own Dictionary row opens this.
const OWN_GORO_ENTRY = {
  entSeq: 990106,
  found: true,
  headword: "頃合い",
  reading: "ころあい",
  jlptLevel: null,
  senses: [{ glosses: ["suitable time"], partsOfSpeech: ["n"] }],
  kanjiForms: ["頃合い"],
  readings: ["ころあい"],
  pitch: null,
  srsLevel: null,
  mastery: null,
  kanji: [],
};

// The entry of この頃 (a Phrase, issue #97): the Lookup of 頃 inside it shows this.
const KONO_GORO_ENTRY = {
  entSeq: 1000001,
  found: true,
  headword: "この頃",
  reading: "このごろ",
  jlptLevel: "N4",
  senses: [{ glosses: ["these days"], partsOfSpeech: ["n-adv"] }],
  kanjiForms: ["この頃"],
  readings: ["このごろ"],
  pitch: null,
  srsLevel: null,
  mastery: 0,
  kanji: [],
};

// A Mined Sentence whose Target Word is the Story's 学校 (issue #151).
const MINED_SCHOOL: MinedSentence = {
  id: "11111111-1111-4111-8111-111111111111",
  text: "毎日学校に行く。",
  source: "Persona 5",
  targets: [{ entSeq: 990101, spelling: "学校" }],
  translation: "I go to school every day.",
  hasSnapshot: false,
  hasVoiceClip: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

function makeStory(overrides: Partial<Story> = {}): Story {
  return {
    id: "st-1",
    title: "がっこうの 一日",
    titleEn: "A Day at School",
    theme: "school life",
    origin: "automatic",
    genre: "diary",
    text: "がっこうで勉強しました。みせにいきました。",
    createdAt: "2026-11-01T09:00:00Z",
    attempts: 1,
    sentences: [
      {
        ja: "がっこうで勉強しました。",
        en: "I studied at school.",
        tokens: [
          { surface: "がっこう", start: 0, end: 4, reading: "がっこう", entSeq: 990101, tag: "known", srsLevel: 4, showFurigana: false },
          { surface: "で", start: 4, end: 5, reading: "で", tag: "unknown", showFurigana: false },
          { surface: "勉強", start: 5, end: 7, reading: "べんきょう", entSeq: 990104, tag: "unknown", showFurigana: true },
          { surface: "しました", start: 7, end: 11, reading: "しました", tag: "unknown", showFurigana: false },
        ],
        grammarSpans: [
          {
            start: 7,
            end: 11,
            grammarPointId: "12",
            isFocus: true,
            pattern: "～てしまう",
            meaning: "completing something; unfortunately doing",
            jlptLevel: "N4",
          },
        ],
        phrases: [],
      },
      {
        ja: "みせにいきました。",
        en: "I went to the shop.",
        tokens: [
          { surface: "みせ", start: 0, end: 2, reading: "みせ", entSeq: 990103, tag: "unknown", showFurigana: false },
          { surface: "に", start: 2, end: 3, reading: "に", tag: "unknown", showFurigana: false },
          { surface: "いきました", start: 3, end: 7, reading: "いきました", tag: "unknown", showFurigana: false },
        ],
        grammarSpans: [],
        phrases: [],
      },
    ],
    questions: [{ position: 0, promptJa: "どこで べんきょう しましたか。", optionsJa: ["がっこう", "いえ"] }],
    vocabItems: [
      { entSeq: 990101, ja: "学校", en: "school", isKnown: true, isFocus: false },
      { entSeq: 990103, ja: "店", en: "shop", isKnown: false, isFocus: true },
    ],
    ...overrides,
  } as Story;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

interface Recorded {
  method: string;
  path: string;
  body: unknown;
}

/** A stateful fake of the API for one Story. */
function fakeApi(
  opts: {
    story?: Story;
    blurTranslation?: boolean;
    failReadingPut?: number;
    failReadPut?: number;
    failRate?: boolean;
    library?: Story[];
    /** Whether the `speech` task has a provider (Read Aloud); off by default. */
    speech?: boolean;
    /** Replaces the answer for a clip, keyed `title` or the sentence index. */
    clip?: Record<string, () => Response>;
    /** The Learner's Mined Sentences (issue #151); a Dictionary Entry lists those that target its word. */
    mined?: MinedSentence[];
  } = {},
) {
  const story = opts.story ?? makeStory();
  const requests: Recorded[] = [];
  let readingPutFailures = opts.failReadingPut ?? 0;
  let readPutFailures = opts.failReadPut ?? 0;
  const lists = [
    { id: "l1", name: "Saved", boosting: true, isDefault: true, itemCount: 1 },
    { id: "l2", name: "Travel", boosting: false, isDefault: false, itemCount: 3 },
  ];

  const fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;
    const text = method === "GET" ? "" : await req.text();
    const body: unknown = text ? JSON.parse(text) : undefined;
    requests.push({ method, path, body });

    if (path === "/reading-settings" && method === "GET") {
      return json(200, { blurTranslation: opts.blurTranslation ?? true, lookupHoldMs: 800 });
    }
    if (path === "/reading-settings" && method === "PUT") {
      if (readingPutFailures > 0) {
        readingPutFailures -= 1;
        return json(500, { message: "the server is busy" });
      }
      return json(200, body);
    }
    if (path === "/item-lists" && method === "GET") return json(200, { items: lists, defaultListId: "l1" });
    if (path === "/item-lists" && method === "POST") {
      return json(201, { id: "l3", name: (body as { name: string }).name, boosting: false, isDefault: false, itemCount: 0 });
    }
    if (/^\/item-lists\/[^/]+\/items$/.test(path) && method === "POST") return new Response(null, { status: 204 });
    if (path === "/weak-signals" && method === "POST") return new Response(null, { status: 204 });
    if (path === "/stories/st-1/read" && method === "PUT") {
      if (readPutFailures > 0) {
        readPutFailures -= 1;
        return json(503, { message: "the server is offline" });
      }
      return new Response(null, { status: 204 });
    }
    if (path === "/stories/st-1/rate" && method === "POST") {
      if (opts.failRate) return json(503, { message: "the server is offline" });
      return new Response(null, { status: 204 });
    }
    if (path === "/stories/st-1/answers" && method === "POST") {
      return json(200, { correct: true, practiceRecorded: true });
    }
    if (path === "/ai-tasks" && method === "GET") {
      return json(200, [
        { task: "story", providerId: "p1" },
        { task: "speech", providerId: opts.speech ? "p1" : null },
      ]);
    }
    const clip = path.match(/^\/stories\/st-1\/(title|sentences\/(\d+))\/audio$/);
    if (clip && method === "GET") {
      const which = clip[2] ?? "title";
      const override = opts.clip?.[which];
      if (override) return override();
      return new Response(new TextEncoder().encode(which), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    }
    // The Dictionary Entry's Mined Sentences (issue #151): none unless a test gives some.
    if (path === "/mining/sentences" && method === "GET") {
      const entSeq = Number(url.searchParams.get("entSeq"));
      const items = (opts.mined ?? []).filter((m) => m.targets.some((t) => t.entSeq === entSeq));
      return json(200, { items, total: items.length, limit: 50, offset: 0 });
    }
    const voiceClip = path.match(/^\/mining\/sentences\/([^/]+)\/voice-clip$/);
    if (voiceClip && method === "GET") {
      return new Response(new TextEncoder().encode("voice-clip"), { status: 200, headers: { "Content-Type": "audio/ogg" } });
    }
    if (path === "/dictionary/entries/990101") return json(200, SCHOOL_ENTRY);
    if (path === "/dictionary/entries/990103") return json(404, { message: "no such entry" });
    if (path === "/dictionary/entries/1000001") return json(200, KONO_GORO_ENTRY);
    if (path === "/dictionary/entries/990106") return json(200, OWN_GORO_ENTRY);
    if (path === "/stories/st-1" && method === "GET") return json(200, story);
    if (path === "/stories/today") return json(404, { message: "none" });
    if (path === "/stories") return json(200, { items: opts.library ?? [story], total: (opts.library ?? [story]).length, limit: 20, offset: 0 });
    if (path === "/story-settings") return json(200, { furiganaThresholdSrsLevel: 3, preferredGenre: "", preferredTheme: "" });
    return json(404, { message: "not found" });
  };

  const client: ApiClient = createApiClient({ baseUrl: "http://api.test", fetch });
  return { client, requests };
}

const requestsTo = (requests: Recorded[], path: string, method?: string) =>
  requests.filter((r) => r.path === path && (method === undefined || r.method === method));

function ReaderHarness({ client }: { client: ApiClient }) {
  const view = useStory(client);
  const { openStory } = view;
  useEffect(() => {
    void openStory("st-1");
  }, [openStory]);
  if (!view.story) return <p>Loading the Story</p>;
  return <StoryReader key={view.story.id} client={client} view={view} story={view.story} />;
}

// Where the reader's footer Prev/Next actually navigate to; the probe sits
// inside the router and records every pathname it lands on.
function LocationProbe({ report }: { report: (path: string) => void }) {
  const location = useLocation();
  useEffect(() => {
    report(location.pathname);
  }, [location.pathname, report]);
  return null;
}

async function renderReader(opts: Parameters<typeof fakeApi>[0] = {}, language: InterfaceLanguage = "en") {
  const api = fakeApi(opts);
  const paths: string[] = [];
  const view = render(
    <MemoryRouter>
      <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
        <LocationProbe report={(p) => paths.push(p)} />
        <ReaderHarness client={api.client} />
      </InterfaceLanguageProvider>
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 1 });
  return { ...api, paths, ...view };
}

const token = (container: HTMLElement, sentence: number, index: number) =>
  container.querySelector<HTMLElement>(`[data-token="${sentence}-${index}"]`) as HTMLElement;

describe("Story reader: text", () => {
  it("renders the Story text with furigana as <ruby> over the base text", async () => {
    const { container } = await renderReader();
    const ruby = container.querySelector("ruby");
    expect(ruby?.textContent).toBe("勉強べんきょう");
    expect(ruby?.querySelector("rt")?.textContent).toBe("べんきょう");
    // A word below the threshold has no ruby at all.
    expect(token(container, 0, 0).querySelector("ruby")).toBeNull();
  });

  it("renders Story text, glosses and AI output as text nodes, never as HTML", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    const story = makeStory({
      title: hostile,
      titleEn: hostile,
      sentences: [
        {
          ja: `${hostile}。`,
          en: hostile,
          tokens: [],
          grammarSpans: [],
          phrases: [],
        },
      ],
      questions: [{ position: 0, promptJa: hostile, optionsJa: [hostile, "いえ"] }],
    });
    const { container } = await renderReader({ story });
    expect(container.querySelector("img")).toBeNull();
    expect(document.querySelector("img[onerror]")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(hostile);
    expect(container.textContent).toContain(hostile);
    // The Reading Panel's sentence and its hidden translation are rendered the
    // same way: text, never markup (issue #77 review).
    fireEvent.click(container.querySelector('[data-sentence="0"]') as HTMLElement);
    const translationButton = screen.getByRole("button", { name: "Sentence Translation" });
    expect(translationButton.textContent).toContain(hostile);
    expect(document.querySelector("img[onerror]")).toBeNull();
  });

  it("the Story Title's English translation is hidden until revealed", async () => {
    await renderReader();
    const toggle = screen.getByRole("button", { name: /A Day at School/ });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps the English meta line exactly as it was before the string table", async () => {
    // The pre-#125 line: the raw Genre id, the two Origin words, and a
    // toDateString() date — not the table's capitalised Genre or Intl date.
    const expected = `diary · Automatic · ${new Date("2026-11-01T09:00:00Z").toDateString()}`;
    await renderReader();
    expect(await screen.findByText(expected)).toBeTruthy();
  });

  it.each<StoryTextSize>(["S", "M", "L", "XL"])("sets the furigana step for Story text size %s", async (size) => {
    storyTextSizeStore.setSize(size);
    const { container } = await renderReader();
    const rt = container.querySelector("rt");
    expect(rt?.className).toContain(`text-furigana-${size.toLowerCase()}`);
    expect(container.querySelector('[data-testid="story-column"]')?.getAttribute("style")).toContain("--story-text-size");
  });
});

describe("Story reader: marks", () => {
  it("marks each word by its state: no mark for a Known Item, underline for a linked word, highlight for a Grammar Span", async () => {
    const { container } = await renderReader();
    expect(token(container, 0, 0).className).not.toContain("underline");
    expect(token(container, 0, 2).className).toContain("decoration-lookup-mark");
    expect(token(container, 0, 3).className).toContain("bg-grammar-focus");
    // みせ is a Focus Set item, so its underline takes the Focus colour.
    expect(token(container, 1, 0).className).toContain("decoration-focus");
  });

  it("selects a sentence's background on the selected sentence only", async () => {
    const { container } = await renderReader();
    expect(container.querySelector(".bg-selected-sentence")).toBeNull();
    fireEvent.click(container.querySelector('[data-sentence="1"]') as HTMLElement);
    expect(container.querySelector('[data-sentence="1"]')?.className).toContain("bg-selected-sentence");
  });
});

describe("Story reader: Lookup", () => {
  it("hovering a linked word shows its Lookup in the Reading Panel", async () => {
    const { container } = await renderReader();
    fireEvent.mouseEnter(token(container, 0, 0));
    const lookup = await screen.findByTestId("panel-lookup");
    expect(within(lookup).getByText("がっこう")).toBeTruthy();
    expect(within(lookup).getByText("school")).toBeTruthy();
    // The first sense's Part of Speech, short form, after the reading (issue #132).
    expect(within(lookup).getByTestId("panel-part-of-speech").textContent).toBe("Noun");
    fireEvent.mouseLeave(token(container, 0, 0));
    await waitFor(() => expect(screen.queryByTestId("panel-lookup")).toBeNull());
  });

  it("hovering any word of a Phrase shows the phrase's own Lookup, from its entry (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container, requests } = await renderReader({ story });
    // The second part, 頃: its Lookup is the phrase's, not the word's own.
    fireEvent.mouseEnter(token(container, 0, 1));
    const lookup = await screen.findByTestId("panel-lookup");
    expect(within(lookup).getByText("この頃")).toBeTruthy();
    expect(within(lookup).getByText("these days")).toBeTruthy();
    expect(requestsTo(requests, "/dictionary/entries/1000001", "GET")).toHaveLength(1);
    fireEvent.mouseLeave(token(container, 0, 1));
  });

  it("a Phrase's tokens sit in one wrapper that carries the underline; the words inside carry none (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "known", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    // One wrapper element holds the whole run: the underline is drawn once, across it.
    const run = token(container, 0, 0).parentElement as HTMLElement;
    expect(run.hasAttribute("data-phrase-run")).toBe(true);
    expect(run.contains(token(container, 0, 1))).toBe(true);
    expect(run.className).toContain("underline");
    expect(run.className).toContain("decoration-dotted");
    expect(run.className).toContain("decoration-lookup-mark");
    // The words inside it take no underline of their own, the Known one included.
    expect(token(container, 0, 0).classList.contains("underline")).toBe(false);
    expect(token(container, 0, 1).classList.contains("underline")).toBe(false);
    expect(token(container, 0, 0).hasAttribute("data-phrase-edge")).toBe(false);
    // は is outside the phrase: no wrapper, and no underline.
    expect(token(container, 0, 2).parentElement).not.toBe(run);
    expect(token(container, 0, 2).classList.contains("underline")).toBe(false);
  });

  it("a Phrase broken in the middle by a Grammar Span renders as two wrapper runs (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "一二三",
          en: "one two three",
          tokens: [
            { surface: "一", start: 0, end: 1, reading: "いち", entSeq: 990201, tag: "unknown", showFurigana: false },
            { surface: "二", start: 1, end: 2, reading: "に", entSeq: 990202, tag: "unknown", showFurigana: false },
            { surface: "三", start: 2, end: 3, reading: "さん", entSeq: 990203, tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [
            { start: 1, end: 2, grammarPointId: "12", isFocus: false, pattern: "～に", meaning: "toward", jlptLevel: "N4" },
          ],
          phrases: [{ start: 0, end: 3, entSeq: 1000002, ja: "一二三", en: "one two three" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    const runs = container.querySelectorAll("[data-phrase-run]");
    expect(runs).toHaveLength(2);
    expect(token(container, 0, 0).parentElement).toBe(runs[0]);
    expect(token(container, 0, 2).parentElement).toBe(runs[1]);
    // The Grammar Span's word sits between them, outside both runs.
    expect(token(container, 0, 1).parentElement?.hasAttribute("data-phrase-run")).toBe(false);
  });

  it("a Focus word inside a Phrase keeps its Focus underline, and the run's lookup underline stays off it (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この店は",
          en: "This shop, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "店", start: 2, end: 3, reading: "みせ", entSeq: 990103, tag: "unknown", showFurigana: false },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この店", en: "this shop" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    // 店 is a Focus Set item (in the story's vocabItems): its own Focus underline, not the run's.
    expect(token(container, 0, 1).classList.contains("decoration-focus")).toBe(true);
    expect(token(container, 0, 1).classList.contains("decoration-lookup-mark")).toBe(false);
    expect(token(container, 0, 0).parentElement?.hasAttribute("data-phrase-run")).toBe(true);
  });

  it("hovering a Phrase whose words are all Known still shows the phrase's Lookup (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "known", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "known", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    fireEvent.mouseEnter(token(container, 0, 1));
    const lookup = await screen.findByTestId("panel-lookup");
    expect(within(lookup).getByText("この頃")).toBeTruthy();
    fireEvent.mouseLeave(token(container, 0, 1));
  });

  it("the menu's Phrase Dictionary on a phrase word opens the Dictionary Entry for the phrase's entSeq (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container, requests } = await renderReader({ story });
    fireEvent.click(token(container, 0, 1));
    fireEvent.click(await screen.findByRole("button", { name: "Phrase Dictionary" }));
    const dialog = await screen.findByTestId("dictionary-window");
    expect(dialog.textContent).toContain("この頃");
    expect(requestsTo(requests, "/dictionary/entries/1000001", "GET")).toHaveLength(1);
  });

  it("a phrase word with no entry of its own still gets an enabled Dictionary that opens the phrase (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    fireEvent.click(token(container, 0, 1));
    const dictionary = await screen.findByRole("button", { name: "Dictionary" });
    expect(dictionary.hasAttribute("disabled")).toBe(false);
    fireEvent.click(dictionary);
    expect((await screen.findByTestId("dictionary-window")).textContent).toContain("この頃");
  });

  it("a linked phrase word offers its own Dictionary row and a Phrase Dictionary row (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container } = await renderReader({ story });
    fireEvent.click(token(container, 0, 1));
    expect(await screen.findByRole("button", { name: "Dictionary" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Phrase Dictionary" })).toBeTruthy();
  });

  it("the menu's Dictionary on a phrase word opens its own entry, once, and the Phrase Dictionary row opens the phrase, once (issue #97)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "この頃は",
          en: "These days, ...",
          tokens: [
            { surface: "この", start: 0, end: 2, reading: "この", entSeq: 990105, tag: "unknown", showFurigana: false },
            { surface: "頃", start: 2, end: 3, reading: "ころ", entSeq: 990106, tag: "unknown", showFurigana: true },
            { surface: "は", start: 3, end: 4, reading: "は", tag: "unknown", showFurigana: false },
          ],
          grammarSpans: [],
          phrases: [{ start: 0, end: 3, entSeq: 1000001, ja: "この頃", en: "these days" }],
        },
      ],
    });
    const { container, requests } = await renderReader({ story });
    fireEvent.click(token(container, 0, 1));
    fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
    const own = await screen.findByTestId("dictionary-window");
    await waitFor(() => expect(own.textContent).toContain("頃合い"));
    expect(requestsTo(requests, "/dictionary/entries/990106", "GET")).toHaveLength(1);
    expect(requestsTo(requests, "/dictionary/entries/1000001", "GET")).toHaveLength(1);
    fireEvent.keyDown(own, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());

    fireEvent.click(token(container, 0, 1));
    fireEvent.click(await screen.findByRole("button", { name: "Phrase Dictionary" }));
    const phrase = await screen.findByTestId("dictionary-window");
    await waitFor(() => expect(phrase.textContent).toContain("この頃"));
    expect(requestsTo(requests, "/dictionary/entries/1000001", "GET")).toHaveLength(1);
    expect(requestsTo(requests, "/dictionary/entries/990106", "GET")).toHaveLength(1);
  });

  it("a press elsewhere on the page closes the Lookup Menu (issue #97)", async () => {
    const { container } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    await screen.findByRole("button", { name: "Dictionary" });
    fireEvent.mouseDown(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dictionary" })).toBeNull());
  });

  it("in ja-furigana the Word meaning row shows the Japanese Part of Speech, its reading in ruby", async () => {
    const { container } = await renderReader({}, "ja-furigana");
    fireEvent.mouseEnter(token(container, 0, 0));
    const lookup = await screen.findByTestId("panel-lookup");
    const partOfSpeech = within(lookup).getByTestId("panel-part-of-speech");
    // The sentence a screen reader hears is the plain word; the reading sits in <rt>.
    expect(partOfSpeech.querySelector(".sr-only")?.textContent).toBe("名詞");
    expect(partOfSpeech.querySelector("ruby rt")?.textContent).toBe("めいし");
    fireEvent.mouseLeave(token(container, 0, 0));
  });

  it("a particle with a Grammar Catalogue hint shows its point on hover, with no menu and no Weak Signal (issue #98)", async () => {
    const story = makeStory({
      sentences: [
        {
          ja: "は",
          en: "topic",
          tokens: [
            {
              surface: "は",
              start: 0,
              end: 1,
              reading: "は",
              tag: "unknown",
              showFurigana: false,
              grammarHint: { grammarPointId: "7", pattern: "は", meaning: "topic marker", jlptLevel: "N5" },
            },
          ],
          grammarSpans: [],
          phrases: [],
        },
      ],
      vocabItems: [],
    });
    const { container, requests } = await renderReader({ story });
    const particle = token(container, 0, 0);
    expect(particle.tabIndex).toBe(0); // the hint makes it reachable
    fireEvent.mouseEnter(particle);
    const lookup = await screen.findByTestId("panel-lookup");
    expect(within(lookup).getByText("topic marker")).toBeTruthy();
    fireEvent.click(particle);
    expect(screen.queryByRole("button", { name: "Dictionary" })).toBeNull(); // no Lookup Menu
    expect(particle.getAttribute("aria-expanded")).toBeNull(); // no popup to expand
    expect(particle.getAttribute("aria-haspopup")).toBeNull();
    expect(requestsTo(requests, "/weak-signals", "POST")).toHaveLength(0);
  });

  it("a Lookup shows the current SRS Level of its word, and of its Grammar Point, and nothing when there is none", async () => {
    const hint = (srsLevel?: number) => ({
      grammarPointId: "7",
      pattern: "は",
      meaning: "topic marker",
      jlptLevel: "N5" as const,
      ...(srsLevel === undefined ? {} : { srsLevel }),
    });
    const story = makeStory({
      sentences: [
        {
          ja: "はは",
          en: "topic",
          tokens: [
            { surface: "は", start: 0, end: 1, reading: "は", tag: "unknown", showFurigana: false, grammarHint: hint(5) },
            { surface: "は", start: 1, end: 2, reading: "は", tag: "unknown", showFurigana: false, grammarHint: hint() },
          ],
          grammarSpans: [],
          phrases: [],
        },
      ],
      vocabItems: [],
    });
    const { container } = await renderReader({ story });
    fireEvent.mouseEnter(token(container, 0, 0));
    expect(within(await screen.findByTestId("panel-lookup")).getByText("SRS 5")).toBeTruthy();
    fireEvent.mouseLeave(token(container, 0, 0));
    await waitFor(() => expect(screen.queryByTestId("panel-lookup")).toBeNull());
    fireEvent.mouseEnter(token(container, 0, 1));
    const bare = await screen.findByTestId("panel-lookup");
    expect(within(bare).queryByText(/^SRS /)).toBeNull();
  });

  it("the dictionary Lookup row shows the word's SRS Level", async () => {
    const { container } = await renderReader();
    fireEvent.mouseEnter(token(container, 0, 0));
    const lookup = await screen.findByTestId("panel-lookup");
    expect(within(lookup).getByText("SRS 4")).toBeTruthy();
  });

  it("hovering another word while the Lookup Menu is open shows its Lookup once the menu closes", async () => {
    const { container } = await renderReader();
    // Open the menu on a dictionary word, then move the pointer across the
    // Grammar Span word while the menu is still open.
    fireEvent.mouseEnter(token(container, 0, 0));
    fireEvent.click(token(container, 0, 0));
    fireEvent.mouseLeave(token(container, 0, 0));
    fireEvent.mouseEnter(token(container, 0, 3));
    // Closing the menu (Escape) must not need a fresh mouseenter on the word.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dictionary" })).toBeNull());
    const lookup = await screen.findByTestId("panel-lookup");
    expect(lookup.textContent).toContain("てしまう");
  });

  it("focusing a word (keyboard) shows the same Lookup and selects its sentence", async () => {
    const { container } = await renderReader();
    fireEvent.focus(token(container, 0, 0));
    expect(await screen.findByTestId("panel-lookup")).toBeTruthy();
    expect(container.querySelector('[data-sentence="0"]')?.className).toContain("bg-selected-sentence");
  });

  it("Tab reaches exactly the words with a Dictionary Entry or a Grammar Span", async () => {
    const { container } = await renderReader();
    expect(token(container, 0, 0).tabIndex).toBe(0); // linked
    expect(token(container, 0, 1).tabIndex).toBe(-1); // plain particle: not in the tab order
    expect(token(container, 0, 3).tabIndex).toBe(0); // inside a Grammar Span
  });

  it("a click opens the Lookup Menu next to the word, with the Grammar option for a span", async () => {
    const { container } = await renderReader();
    fireEvent.click(token(container, 0, 3));
    const menu = await screen.findByRole("button", { name: "Grammar" });
    expect(menu).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save to…" })).toBeTruthy();
    expect(token(container, 0, 3).getAttribute("aria-expanded")).toBe("true");
  });

  it("Dictionary opens the Dictionary Entry with every sense", async () => {
    const { container } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
    const dialog = await screen.findByTestId("dictionary-window");
    expect(within(dialog).getByText("school")).toBeTruthy();
    expect(within(dialog).getByText("Noun")).toBeTruthy();
    expect(within(dialog).getByText("colloquial reading")).toBeTruthy();
    expect(within(dialog).getByText("downstep after mora 3")).toBeTruthy();
  });

  it("the Dictionary Entry lists the word's Mined Sentences, with its Target Word highlighted (issue 151)", async () => {
    const { container } = await renderReader({ mined: [MINED_SCHOOL] });
    fireEvent.click(token(container, 0, 0));
    fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
    const dialog = await screen.findByTestId("dictionary-window");
    const section = await within(dialog).findByTestId("mined-sentences");
    expect(within(section).getByRole("heading", { name: "Mined Sentences" })).toBeTruthy();
    expect(section.querySelector("mark")?.textContent).toBe("学校");
    expect(section.textContent).toContain("Source: Persona 5");
  });

  it("the Lookup never shows Mined Sentences, and does not ask for them (issue 151)", async () => {
    const { container, requests } = await renderReader({ mined: [MINED_SCHOOL] });
    fireEvent.mouseEnter(token(container, 0, 0));
    await waitFor(() => expect(screen.getByTestId("reading-panel").textContent).toContain("school"));
    expect(screen.queryByTestId("mined-sentences")).toBeNull();
    expect(requestsTo(requests, "/mining/sentences")).toHaveLength(0);
  });

  it("a word with no Mined Sentences shows no section at all, not an empty state (issue 151)", async () => {
    const { container, requests } = await renderReader({ mined: [] });
    fireEvent.click(token(container, 0, 0));
    fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
    const dialog = await screen.findByTestId("dictionary-window");
    await waitFor(() => expect(requestsTo(requests, "/mining/sentences", "GET")).toHaveLength(1));
    await waitFor(() => expect(dialog.querySelector('[aria-busy="true"]')).toBeNull());
    expect(within(dialog).queryByTestId("mined-sentences")).toBeNull();
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(dialog.textContent).not.toContain("Mined");
  });

  it("the Grammar Point opens its detail dialog without a request", async () => {
    const { container, requests } = await renderReader();
    const before = requests.length;
    fireEvent.click(token(container, 0, 3));
    fireEvent.click(await screen.findByRole("button", { name: "Grammar" }));
    const dialog = await screen.findByTestId("grammar-window");
    expect(within(dialog).getByText("completing something; unfortunately doing")).toBeTruthy();
    expect(requests.slice(before).some((r) => r.path.startsWith("/dictionary/"))).toBe(false);
  });

  it("the menu closes on Escape", async () => {
    const { container } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    await screen.findByRole("button", { name: "Dictionary" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save to…" })).toBeNull());
  });
});

describe("Story reader: saving to Item Lists", () => {
  it("Save writes to the Default List and says which list it went to", async () => {
    const { container, requests } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    // Save waits for the Item Lists: the row is disabled until they load.
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved to Saved.")).toBeTruthy();
    const saves = requestsTo(requests, "/item-lists/l1/items", "POST");
    expect(saves[0]?.body).toEqual({ itemKind: "vocabulary", itemRef: "990101" });
  });

  it("Save to… saves into the list the Learner picks", async () => {
    const { container, requests } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save to…" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save to…" }));
    const dialog = await screen.findByTestId("save-sheet");
    fireEvent.click(await within(dialog).findByTestId("save-list-l2"));
    await waitFor(() => expect(requestsTo(requests, "/item-lists/l2/items", "POST").length).toBe(1));
  });

  it("creating a list saves into it only after the create succeeds", async () => {
    const { container, requests } = await renderReader();
    fireEvent.click(token(container, 0, 0));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save to…" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save to…" }));
    const dialog = await screen.findByTestId("save-sheet");
    fireEvent.change(within(dialog).getByLabelText("New list name"), { target: { value: "Kanji" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create a new list and save" }));
    await waitFor(() => expect(requestsTo(requests, "/item-lists/l3/items", "POST").length).toBe(1));
    expect(requestsTo(requests, "/item-lists", "POST").length).toBe(1);
  });
});

describe("Story reader: translation, keyboard and the footer", () => {
  it("the Sentence Translation starts hidden; Enter reveals the selected sentence's and reports its Focus Set items", async () => {
    const { container, requests } = await renderReader();
    fireEvent.keyDown(screen.getByTestId("story-reader"), { key: "ArrowRight" });
    expect(container.querySelector('[data-sentence="0"]')?.className).toContain("bg-selected-sentence");
    expect(screen.getByTestId("translation-hidden-note")).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId("story-reader"), { key: "Enter" });
    await waitFor(() => expect(screen.queryByTestId("translation-hidden-note")).toBeNull());
    const put = requestsTo(requests, "/reading-settings", "PUT")[0];
    expect(put?.body).toEqual({ blurTranslation: false, lookupHoldMs: 800 });
    await waitFor(() =>
      expect(requestsTo(requests, "/weak-signals", "POST")[0]?.body).toEqual({
        signals: [{ itemKind: "grammar", itemRef: "12", reason: "translation_unblur" }],
      }),
    );
  });

  it("Left and Right move the selected sentence and stop at the ends", async () => {
    const { container } = await renderReader();
    const reader = screen.getByTestId("story-reader");
    const selectedIndex = () =>
      [0, 1].find((i) => container.querySelector(`[data-sentence="${i}"]`)?.className.includes("bg-selected-sentence"));
    fireEvent.keyDown(reader, { key: "ArrowRight" });
    expect(selectedIndex()).toBe(0);
    fireEvent.keyDown(reader, { key: "ArrowRight" });
    expect(selectedIndex()).toBe(1);
    fireEvent.keyDown(reader, { key: "ArrowRight" });
    expect(selectedIndex()).toBe(1);
    fireEvent.keyDown(reader, { key: "ArrowLeft" });
    expect(selectedIndex()).toBe(0);
  });

  it("a failed reveal keeps the translation hidden, says so, and Retry sends the save again", async () => {
    const { container } = await renderReader({ failReadingPut: 1 });
    fireEvent.click(container.querySelector('[data-sentence="0"]') as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Sentence Translation" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByTestId("translation-hidden-note")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.queryByTestId("translation-hidden-note")).toBeNull();
  });

  it("Mark read sets the Story as read, and the button reads Unmark read after", async () => {
    const { requests } = await renderReader();
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Unmark read" })).toBeTruthy());
    expect(requestsTo(requests, "/stories/st-1/read", "PUT").length).toBe(1);
  });

  it("a failed mark-read gets a Retry that sends just that PUT again", async () => {
    const { requests } = await renderReader({ failReadPut: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("the server is offline");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(requestsTo(requests, "/stories/st-1/read", "PUT").length).toBe(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("button", { name: "Unmark read" })).toBeTruthy();
  });

  it("Rate up sends the rating and shows it pressed", async () => {
    const { requests } = await renderReader();
    fireEvent.click(screen.getByRole("button", { name: "Rate up" }));
    await waitFor(() =>
      expect(requestsTo(requests, "/stories/st-1/rate", "POST")[0]?.body).toBe("up"),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Rate up" }).getAttribute("aria-pressed")).toBe("true"));
  });

  it("a failed rating gets a Retry that sends it again", async () => {
    const { requests } = await renderReader({ failRate: true });
    fireEvent.click(screen.getByRole("button", { name: "Rate down" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("the server is offline");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(requestsTo(requests, "/stories/st-1/rate", "POST").length).toBe(2));
    expect(requestsTo(requests, "/stories/st-1/rate", "POST").every((r) => r.body === "down")).toBe(true);
  });

  it("Prev and Next walk the Library page around the open Story, and stop at the ends", async () => {
    const older = makeStory({ id: "st-0", title: "older" });
    const { paths } = await renderReader({ library: [older, makeStory()] });
    // st-1 sits between st-0 and nothing: Next has nowhere to go.
    await waitFor(() => expect(screen.getByRole("button", { name: "Previous story" }).hasAttribute("disabled")).toBe(false));
    expect(screen.getByRole("button", { name: "Next story" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous story" }));
    await waitFor(() => expect(paths[paths.length - 1]).toBe("/stories/st-0"));
  });

  it("a comprehension question answers once: the POST lands, the options lock, the verdict shows", async () => {
    const { requests } = await renderReader();
    const answer = screen.getByRole("button", { name: "Answer 1: がっこう" });
    fireEvent.click(answer);
    await waitFor(() =>
      expect(requestsTo(requests, "/stories/st-1/answers", "POST")[0]?.body).toEqual({ questionIndex: 0, answerIndex: 0 }),
    );
    expect(await screen.findByText("Correct.")).toBeTruthy();
    await waitFor(() =>
      expect(
        [screen.getByRole("button", { name: "Answer 1: がっこう" }), screen.getByRole("button", { name: "Answer 2: いえ" })].every(
          (b) => b.hasAttribute("disabled"),
        ),
      ).toBe(true),
    );
    expect(requestsTo(requests, "/stories/st-1/answers", "POST").length).toBe(1);
  });

  it("links to Practice for this Story", async () => {
    await renderReader();
    const link = screen.getByRole("link", { name: "Practice this Story" });
    expect(link.getAttribute("href")).toBe("/practice?storyId=st-1");
  });
});

describe("Story reader: failed lookups and gestures", () => {
  it("a failed dictionary word is not refetched by repeated hovers, but a press tries once more", async () => {
    const { container, requests } = await renderReader();
    const word = token(container, 1, 0); // みせ, entSeq 990103: the fake answers 404
    const lookups = () => requestsTo(requests, "/dictionary/entries/990103").length;

    fireEvent.mouseEnter(word);
    await waitFor(() => expect(lookups()).toBe(1));
    fireEvent.mouseLeave(word);
    fireEvent.mouseEnter(word);
    fireEvent.mouseLeave(word);
    fireEvent.mouseEnter(word);
    await new Promise((r) => setTimeout(r, 0));
    expect(lookups()).toBe(1); // hovering a failed word costs nothing (issue #77 review)

    // A press still opens the menu and makes one fresh attempt; the Dictionary
    // row stays dimmed until that attempt answers.
    fireEvent.click(word);
    await waitFor(() => expect(lookups()).toBe(2));
    const row = await screen.findByRole("button", { name: "Dictionary" });
    expect(row.hasAttribute("disabled")).toBe(true);
    expect(row.textContent).toContain("The dictionary did not answer");

    // Pressing the same word again closes the menu — a toggle — without spending
    // another request (issue #77 review).
    fireEvent.mouseDown(word);
    fireEvent.mouseUp(word);
    fireEvent.click(word);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save to…" })).toBeNull());
    expect(lookups()).toBe(2);

    // A further press opens it again with one more single attempt.
    fireEvent.mouseDown(word);
    fireEvent.mouseUp(word);
    fireEvent.click(word);
    await screen.findByRole("button", { name: "Save to…" });
    await waitFor(() => expect(lookups()).toBe(3));
  });

  it("re-pressing the word that owns the open menu closes it instead of reopening it", async () => {
    const { container } = await renderReader();
    const word = token(container, 0, 0);
    fireEvent.click(word);
    await screen.findByRole("button", { name: "Dictionary" });
    fireEvent.mouseDown(word, { detail: 1 }); // a real press, before Radix dismisses
    fireEvent.mouseUp(word);
    fireEvent.click(word, { detail: 1 });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Dictionary" })).toBeNull());
    expect(word.getAttribute("aria-expanded")).toBe("false");
  });

  it("a double click is exactly one toggle: its second press never closes the menu", async () => {
    const { container } = await renderReader();
    const word = token(container, 0, 0);
    fireEvent.mouseDown(word, { detail: 1 }); // the first press of the double click…
    fireEvent.mouseUp(word);
    fireEvent.click(word, { detail: 1 }); // …opens
    await screen.findByRole("button", { name: "Dictionary" });
    fireEvent.mouseDown(word, { detail: 2 }); // the browser counts the second press
    fireEvent.mouseUp(word);
    fireEvent.click(word, { detail: 2 }); // …and its click is dropped
    await screen.findByRole("button", { name: "Dictionary" }); // the same menu, never close-and-reopen
    expect(word.getAttribute("aria-expanded")).toBe("true");
  });

  it("a text selection swallows the pointer click, but Enter on the word still opens its menu", async () => {
    const { container } = await renderReader();
    const word = token(container, 0, 0);
    const range = document.createRange();
    range.selectNodeContents(word);
    const selection = window.getSelection();
    act(() => {
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    fireEvent.click(word);
    expect(screen.queryByRole("button", { name: "Dictionary" })).toBeNull(); // copying is not a press
    fireEvent.keyDown(word, { key: "Enter" });
    await screen.findByRole("button", { name: "Dictionary" });
    selection?.removeAllRanges();
  });

  it("opening a word's menu reports its Lookup signal exactly once", async () => {
    const { container, requests } = await renderReader();
    const word = token(container, 0, 0);
    fireEvent.click(word);
    await waitFor(() =>
      expect(requestsTo(requests, "/weak-signals", "POST")[0]?.body).toEqual({
        signals: [{ itemKind: "vocabulary", itemRef: "990101", reason: "lookup" }],
      }),
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save to…" })).toBeNull());
    fireEvent.click(word); // the same word again: the signal is not sent twice
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save to…" })).toBeTruthy());
    expect(requestsTo(requests, "/weak-signals", "POST").length).toBe(1);
  });

  it("Escape closes the Dictionary Entry and puts focus back on the word", async () => {
    const { container } = await renderReader();
    const word = token(container, 0, 0);
    fireEvent.click(word);
    fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
    const dialog = await screen.findByTestId("dictionary-window");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());
    expect(document.activeElement).toBe(word);
  });
});

describe("Story reader: copying", () => {
  it("a copied paragraph is clean Japanese, without furigana", async () => {
    const { container } = await renderReader();
    const setData = vi.fn();
    const paragraph = container.querySelector('[data-sentence="0"]') as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    const selection = window.getSelection();
    act(() => {
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    const copy = new Event("copy", { cancelable: true });
    Object.defineProperty(copy, "clipboardData", { value: { setData } });
    document.dispatchEvent(copy);
    expect(setData).toHaveBeenCalledWith("text/plain", "がっこうで勉強しました。");
    expect(copy.defaultPrevented).toBe(true);
    selection?.removeAllRanges();
  });
});

// Read Aloud (issue #143): the bar, the Reading Panel's replay, and what they
// ask the server for. The browser's audio is a stand-in that records which clip
// it was given (each fake clip's bytes are its own name).
class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  static played: string[] = [];
  src = "";
  defaultPlaybackRate = 1;
  playbackRate = 1;
  paused = true;
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  load() {
    if (this.src) queueMicrotask(() => this.dispatchEvent(new Event("canplay")));
  }
  async play() {
    this.paused = false;
    FakeAudio.played.push(this.src);
  }
  pause() {
    this.paused = true;
  }
  removeAttribute() {
    this.src = "";
  }
  /** The clip plays to its end. */
  end() {
    this.paused = true;
    this.dispatchEvent(new Event("ended"));
  }
}

describe("Story reader: Read Aloud", () => {
  const blobText = new Map<string, string>();

  beforeEach(() => {
    FakeAudio.all = [];
    FakeAudio.played = [];
    blobText.clear();
    let n = 0;
    vi.stubGlobal("Audio", FakeAudio);
    // jsdom has no object URLs; patch the two statics and keep URL itself.
    URL.createObjectURL = (blob: Blob) => {
      const url = `blob:clip-${n++}`;
      const reader = new FileReader();
      reader.onload = () => blobText.set(url, String(reader.result));
      reader.readAsText(blob);
      return url;
    };
    URL.revokeObjectURL = () => undefined;
    window.localStorage.removeItem("vjt.readAloudSpeed");
  });

  /** The clips the audio element has been told to play, by name (`title`, `0`, ...). */
  const played = () => FakeAudio.played.map((url) => blobText.get(url));
  const audio = () => FakeAudio.all.at(-1) as FakeAudio;
  const bar = () => screen.findByTestId("read-aloud-bar");
  /** The Reading Panel's own replay button (the bar has a Repeat button with the same label). */
  const panelReplay = () => {
    const panel = screen.queryByTestId("reading-panel");
    return panel ? within(panel).queryByRole("button", { name: "Replay this sentence" }) : null;
  };
  const selectedSentence = (container: HTMLElement) =>
    container.querySelector('[data-sentence].bg-selected-sentence')?.getAttribute("data-sentence") ?? null;

  it("shows nothing when no speech provider is assigned", async () => {
    const { container } = await renderReader();
    fireEvent.click(container.querySelector('[data-sentence="0"]') as HTMLElement);
    await screen.findByRole("button", { name: "Sentence Translation" });
    // Let the assignments answer before concluding the bar is not coming.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("read-aloud-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Replay this sentence" })).toBeNull();
  });

  it("draws the bar with its labelled controls once a speech provider is assigned", async () => {
    await renderReader({ speech: true });
    const region = within(await bar());
    expect(region.getByRole("button", { name: "Previous sentence" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Next sentence" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Playback speed 1×" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Read Aloud" })).toBeTruthy();
  });

  it("puts nothing on the Story text itself", async () => {
    const { container } = await renderReader({ speech: true });
    await bar();
    expect(container.querySelector('[data-testid="story-column"] button')).toBeNull();
  });

  it("replays the selected sentence from the Reading Panel, without moving the selection", async () => {
    const { container, requests } = await renderReader({ speech: true });
    await bar();
    expect(panelReplay()).toBeNull();

    fireEvent.click(container.querySelector('[data-sentence="1"]') as HTMLElement);
    fireEvent.click(panelReplay() as HTMLElement);

    await waitFor(() => expect(played()).toEqual(["1"]));
    expect(requestsTo(requests, "/stories/st-1/sentences/1/audio", "GET")).toHaveLength(1);
    expect(selectedSentence(container)).toBe("1");
  });

  it("has a Repeat button between previous and play, disabled until something plays", async () => {
    await renderReader({ speech: true });
    const region = within(await bar());
    const names = region.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 4)).toEqual(["Previous sentence", "Replay this sentence", "Play", "Next sentence"]);
    expect((region.getByRole("button", { name: "Replay this sentence" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Repeat restarts the playing clip and the Story carries on", async () => {
    await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    const repeat = region.getByRole("button", { name: "Replay this sentence" }) as HTMLButtonElement;
    await waitFor(() => expect(repeat.disabled).toBe(false));
    fireEvent.click(repeat);
    await waitFor(() => expect(played()).toEqual(["title", "title"]));

    act(() => audio().end());
    await waitFor(() => expect(played()).toEqual(["title", "title", "0"]));
  });

  it("disables Repeat when a clip fails and the bar shows the error", async () => {
    await renderReader({
      speech: true,
      clip: { title: () => json(502, { code: "speech_rate_limited", message: "The speech provider is busy" }) },
    });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    const alert = await region.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect((region.getByRole("button", { name: "Replay this sentence" }) as HTMLButtonElement).disabled).toBe(true);
  });

  describe("with a Voice Clip in the Dictionary Entry (issue 151)", () => {
    const WITH_CLIP: MinedSentence = { ...MINED_SCHOOL, hasVoiceClip: true };
    const heard = () => FakeAudio.all.filter((a) => !a.paused).map((a) => blobText.get(a.src));

    async function openDictionary(container: HTMLElement) {
      fireEvent.click(token(container, 0, 0));
      fireEvent.click(await screen.findByRole("button", { name: "Dictionary" }));
      const dialog = await screen.findByTestId("dictionary-window");
      return within(await within(dialog).findByTestId("mined-sentences"));
    }

    it("pauses Read Aloud when a Voice Clip is played", async () => {
      const { container } = await renderReader({ speech: true, mined: [WITH_CLIP] });
      fireEvent.click(within(await bar()).getByRole("button", { name: "Play" }));
      await waitFor(() => expect(heard()).toEqual(["title"]));

      const mined = await openDictionary(container);
      fireEvent.click(mined.getByRole("button", { name: "Play the Voice Clip" }));
      await waitFor(() => expect(heard()).toEqual(["voice-clip"]));
      expect(within(screen.getByTestId("read-aloud-bar")).getByRole("button", { name: "Play", hidden: true })).toBeTruthy();
    });

    it("stops the Voice Clip when Read Aloud starts", async () => {
      const { container } = await renderReader({ speech: true, mined: [WITH_CLIP] });
      await bar();
      const mined = await openDictionary(container);
      fireEvent.click(mined.getByRole("button", { name: "Play the Voice Clip" }));
      await waitFor(() => expect(heard()).toEqual(["voice-clip"]));

      // The dialog is modal, so the bar is hidden from the accessibility tree: press it by its test id.
      fireEvent.click(within(screen.getByTestId("read-aloud-bar")).getByRole("button", { name: "Play", hidden: true }));
      await waitFor(() => expect(heard()).toEqual(["title"]));
      expect(mined.getByRole("button", { name: "Play the Voice Clip" })).toBeTruthy();
    });
  });

  it("reads the whole Story from the title, selecting each sentence as it goes", async () => {
    const { container } = await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));

    await waitFor(() => expect(played()).toEqual(["title"]));
    expect(selectedSentence(container)).toBeNull();
    expect(region.getByRole("button", { name: "Pause" })).toBeTruthy();

    act(() => audio().end());
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
    expect(selectedSentence(container)).toBe("0");
    // The Reading Panel follows the playing sentence.
    expect(screen.getByTestId("panel-sentence").textContent).toContain("がっこう");

    act(() => audio().end());
    await waitFor(() => expect(played()).toEqual(["title", "0", "1"]));
    expect(selectedSentence(container)).toBe("1");

    act(() => audio().end());
    await waitFor(() => expect(region.getByRole("button", { name: "Play" })).toBeTruthy());
  });

  it("starts from the title whatever is selected, and jumps to one the Learner picks while it plays", async () => {
    const { container } = await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(container.querySelector('[data-sentence="1"]') as HTMLElement);
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    fireEvent.click(container.querySelector('[data-sentence="0"]') as HTMLElement);
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
  });

  it("pauses and resumes, and steps by sentence", async () => {
    const { container } = await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    const clip = audio().src;
    fireEvent.click(region.getByRole("button", { name: "Pause" }));
    expect(audio().paused).toBe(true);
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(audio().paused).toBe(false));
    // The same clip carries on; it was not fetched or loaded again.
    expect(audio().src).toBe(clip);

    fireEvent.click(region.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(played()).toContain("0"));
    expect(selectedSentence(container)).toBe("0");
    fireEvent.click(region.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(played()).toContain("1"));
    expect(selectedSentence(container)).toBe("1");

    fireEvent.click(region.getByRole("button", { name: "Previous sentence" }));
    await waitFor(() => expect(played().at(-1)).toBe("0"));
    expect(selectedSentence(container)).toBe("0");
  });

  it("cycles the speed, applies it, and remembers it on this device", async () => {
    await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Playback speed 1×" }));
    expect(region.getByRole("button", { name: "Playback speed 1.25×" })).toBeTruthy();
    expect(window.localStorage.getItem("vjt.readAloudSpeed")).toBe("1.25");

    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    expect(audio().playbackRate).toBe(1.25);

    fireEvent.click(region.getByRole("button", { name: "Playback speed 1.25×" }));
    expect(region.getByRole("button", { name: "Playback speed 0.75×" })).toBeTruthy();
    expect(audio().playbackRate).toBe(0.75);
  });

  it("starts at the saved speed", async () => {
    window.localStorage.setItem("vjt.readAloudSpeed", "0.75");
    await renderReader({ speech: true });
    expect(await within(await bar()).findByRole("button", { name: "Playback speed 0.75×" })).toBeTruthy();
  });

  it("stops the Story on a failed clip, shows the error in the bar, and Retry plays it again", async () => {
    let failures = 1;
    await renderReader({
      speech: true,
      clip: {
        title: () =>
          failures-- > 0
            ? json(502, { code: "speech_rate_limited", message: "The speech provider is busy" })
            : new Response(new TextEncoder().encode("title"), { status: 200 }),
      },
    });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));

    const alert = await region.findByRole("alert");
    expect(alert.textContent).toContain("The speech provider is busy");
    expect(played()).toEqual([]);

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    expect(region.queryByRole("alert")).toBeNull();
  });

  it("hides the bar and the replay button when a clip says no provider is assigned", async () => {
    await renderReader({
      speech: true,
      clip: { title: () => json(409, { code: "speech_not_assigned", message: "No speech provider" }) },
    });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.queryByTestId("read-aloud-bar")).toBeNull());
    expect(screen.queryByRole("button", { name: "Replay this sentence" })).toBeNull();
  });

  it("stops playing when the page is hidden", async () => {
    await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(audio().paused).toBe(true);
      expect(region.getByRole("button", { name: "Play" })).toBeTruthy();
    } finally {
      state.mockRestore();
    }
  });

  it("stops playing when the reader goes away", async () => {
    const { unmount } = await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    const element = audio();
    unmount();
    expect(element.paused).toBe(true);
  });

  it("leaves the arrow keys moving sentences, and listening is not a Weak Signal", async () => {
    const { container, requests } = await renderReader({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    // From a control in the bar, as a keyboard Learner would press it.
    fireEvent.keyDown(region.getByRole("button", { name: "Pause" }), { key: "ArrowRight" });
    await waitFor(() => expect(selectedSentence(container)).toBe("0"));
    await waitFor(() => expect(played()).toEqual(["title", "0"]));

    // Nothing was reported, and the translation is still blurred.
    expect(requestsTo(requests, "/weak-signals")).toHaveLength(0);
    expect(requestsTo(requests, "/reading-settings", "PUT")).toHaveLength(0);
    expect(screen.getByTestId("translation-hidden-note")).toBeTruthy();
  });

  it("speaks its controls in Japanese", async () => {
    await renderReader({ speech: true }, "ja");
    const region = within(await bar());
    expect(region.getByRole("button", { name: "再生" })).toBeTruthy();
    expect(region.getByRole("button", { name: "前の文" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "読み上げ" })).toBeTruthy();
  });
});
