import type { ApiClient, MinedSentence, StorySentence } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { InterfaceLanguageProvider, useStory, type InterfaceLanguage } from "@vjt/core";
import { PortalHost } from "@rn-primitives/portal";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";

import { fakeBackHandler, type FakeBackHandler } from "../../test/back-handler-fake.ts";
import { flushPressConfig } from "../../test/press-config.ts";
import { setBackHandlerForTests } from "../useHardwareBack.ts";
import { PIN_SIGNAL_MS, translatePlain, type ReadAloudPlayer } from "@vjt/core";
import type { Rect } from "./measure.ts";
import { StoryReader } from "./StoryReader.tsx";
import { StoryParagraph } from "./StoryText.tsx";
import { StoryTextSizeProvider, useStoryTextSize, type StoryTextSize } from "../storysize/index.tsx";

// Pass the module through, spying on the one call every paragraph render makes:
// it proves which paragraphs React.memo skipped.
const paragraphRenders = vi.hoisted(() => [] as string[]);
vi.mock("@vjt/core", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@vjt/core")>();
  return {
    ...mod,
    sentenceSegments: (sentence: Parameters<typeof mod.sentenceSegments>[0]) => {
      paragraphRenders.push(sentence.ja);
      return mod.sentenceSegments(sentence);
    },
  };
});

// Per-device settings persist in the Android secure store; the test host swaps it for
// an in-memory map so the saved Story text size can be read back.
const secure = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    secure.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    secure.delete(key);
  },
}));

// The Voice Clip player of a Dictionary Entry's Mined Sentences (issue 151): a test hands it a fake one.
const voiceClipHook = vi.hoisted(() => ({ make: null as null | (() => import("@vjt/core").ReadAloudPlayer) }));
vi.mock("../mining/media.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../mining/media.ts")>();
  return { ...mod, createVoiceClipPlayer: () => (voiceClipHook.make ?? mod.createVoiceClipPlayer)() };
});

afterEach(cleanup);

/**
 * The Story Reader (issue #14, standalone since #48; tap-to-select since #171).
 * A tap is a click on react-native-web's Pressable; a swipe the ScrollView takes
 * over is a mouse-down, a scroll, then the click the browser would not turn into
 * a press. Geometry is injected through `measure`, as jsdom measures zero.
 */

/** The hold setting older app versions still read; this reader neither shows nor sends it. */
const HOLD_MS = 800;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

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
  kanji: [
    { literal: "学", known: true, srsLevel: 5, mastery: 0.56 },
    { literal: "校", known: false, srsLevel: null, mastery: null },
  ],
};

const MISE_ENTRY = {
  entSeq: 990103,
  found: true,
  headword: "店",
  reading: "みせ",
  jlptLevel: "N5",
  senses: [{ glosses: ["shop", "store"], partsOfSpeech: ["n"] }],
  kanjiForms: ["店"],
  readings: ["みせ"],
  pitch: { reading: "みせ", moraCount: 2, accentPosition: 0, heiban: true, downstepAfterMora: null },
  srsLevel: null,
  mastery: null,
  kanji: [{ literal: "店", known: false, srsLevel: null, mastery: null }],
};

/**
 * Stateful fake of the API — same fixtures as the web Stories tests, so both
 * hosts prove the same behaviour. `requests` records method, path and body.
 */
// A Mined Sentence whose Target Word is the Story's 店 (issue 151).
const MINED_MISE: MinedSentence = {
  id: "22222222-2222-4222-8222-222222222222",
  text: "あの店は安い。",
  source: "Yakuza 0",
  targets: [{ entSeq: 990103, spelling: "店" }],
  translation: "That shop is cheap.",
  hasSnapshot: false,
  hasVoiceClip: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

function fakeApi(
  opts: {
    blurTranslation?: boolean;
    /** `true` fails every PUT /reading-settings; a number fails that many. */
    failReadingPut?: boolean | number;
    noToday?: boolean;
    /** How POST /stories/generate answers; GET /stories/generation follows it. */
    genOutcome?: "ready" | "running" | "failed";
    /** GET /stories/generation answers 404 (no run has ever happened). */
    noGeneration?: boolean;
    /** Whether the `speech` task has a provider (Read Aloud, #143); off by default. */
    speech?: boolean;
    /** Replaces the answer for a clip, keyed `title` or the sentence index. */
    clip?: Record<string, () => Response>;
    /** Phrases of the first sentence (issue #97); none unless a test asks. */
    phrases?: { start: number; end: number; entSeq: number; ja: string; en: string }[];
    /** Tags the second token of the first sentence Known, so a Phrase over it is all Known (issue #97). */
    allKnownPhrase?: boolean;
    /** The Learner's Mined Sentences (issue #151); a Dictionary Entry lists those that target its word. */
    mined?: MinedSentence[];
    /** How many GETs of the で entry (990102) fail before it answers. */
    deFails?: number;
    /** `true` fails every add to an Item List with this id. */
    failAdd?: string;
    /** `true` fails every removal from a list. */
    failRemove?: boolean;
    /** Holds every add to a list until this resolves. */
    addGate?: Promise<void>;
    /** Holds an add to the list `l2`, or the creation of a list, until this resolves. */
    moveGate?: Promise<void>;
    createGate?: Promise<void>;
    /** Gives べんきょう, which has no entry and no Grammar Span, a grammar hint. */
    hint?: boolean;
  } = {},
) {
  const storyView = {
    id: "st-1",
    title: "がっこうの 一日",
    titleEn: "A Day at School",
    theme: "school life",
    origin: "automatic",
    genre: "diary",
    text: "がっこうでべんきょうしました。",
    createdAt: "2026-11-01T09:00:00Z",
    attempts: 1,
    sentences: [
      {
        ja: "がっこうでべんきょうしました。",
        en: "I studied at school.",
        tokens: [
          {
            surface: "がっこう",
            start: 0,
            end: 4,
            reading: "がっこう",
            dictionary: "学校",
            entSeq: 990101,
            tag: "known",
            srsLevel: 4,
            showFurigana: false,
          },
          {
            surface: "で",
            start: 4,
            end: 5,
            reading: "で",
            entSeq: 990102,
            tag: opts.allKnownPhrase ? "known" : "unknown",
            showFurigana: false,
          },
          {
            surface: "べんきょう",
            start: 5,
            end: 10,
            reading: "勉強",
            tag: "unknown",
            showFurigana: true,
            grammarHint: opts.hint ? { pattern: "～は", meaning: "marks the topic" } : undefined,
          },
          { surface: "しました", start: 10, end: 14, reading: "しました", tag: "unknown", showFurigana: true },
        ],
        grammarSpans: [
          {
            start: 10,
            end: 14,
            grammarPointId: "12",
            isFocus: true,
            pattern: "～てしまう",
            meaning: "completing something; unfortunately doing",
            jlptLevel: "N4",
          },
        ],
        phrases: opts.phrases ?? [],
      },
      {
        ja: "みせにいきました。",
        en: "I went to the shop.",
        tokens: [
          { surface: "みせ", start: 0, end: 2, reading: "みせ", entSeq: 990103, tag: "unknown", showFurigana: false },
          { surface: "に", start: 2, end: 3, reading: "に", tag: "unknown", showFurigana: false },
          { surface: "いきました", start: 3, end: 8, reading: "いきました", tag: "unknown", showFurigana: true },
          // The server sends punctuation as a token too; the first sentence's 。 stays a gap.
          { surface: "。", start: 8, end: 9, reading: "。", tag: "known", showFurigana: false },
        ],
        grammarSpans: [
          {
            start: 2,
            end: 7,
            grammarPointId: "34",
            isFocus: false,
            pattern: "V-te + shimau",
            meaning: "to end up doing; to do completely",
            jlptLevel: "N4",
          },
        ],
        phrases: [],
      },
    ],
    questions: [
      { position: 0, promptJa: "どこで べんきょう しましたか。", optionsJa: ["がっこう", "いえ"] },
    ],
    vocabItems: [
      { entSeq: 990101, ja: "学校", en: "school", isKnown: true, isFocus: true },
      { entSeq: 990103, ja: "店", en: "shop", isKnown: false, isFocus: true },
    ],
  };
  const page = { items: [storyView], total: 1, limit: 10, offset: 0 };
  // Adjacent Stories for the footer prev/next test (#45): same body, and the
  // English titles differ so a test can prove which Story the reader shows.
  page.items.push(
    { ...storyView, id: "st-2", titleEn: "Weekend in Kyoto" },
    { ...storyView, id: "st-3", titleEn: "Late Night Ramen" },
  );

  const requests: { method: string; path: string; body: unknown }[] = [];
  const settings = { furiganaThresholdSrsLevel: 3, preferredGenre: "", preferredTheme: "" };
  const readingSettings = { blurTranslation: opts.blurTranslation ?? true, lookupHoldMs: HOLD_MS };
  // How many PUT /reading-settings still have to fail before one works.
  let readingPutFailures =
    opts.failReadingPut === true ? Number.POSITIVE_INFINITY : Number(opts.failReadingPut ?? 0);

  // On-demand generation (#33/#34): the run lives "on the server"; GET hands out
  // snapshots, and "running" turns ready after two polls so the bar can move.
  let generation: Record<string, unknown> = { status: "idle", stage: null, percent: 0 };
  let genPolls = 0;

  const itemLists = [
    { id: "l1", name: "Saved", boosting: true, isDefault: true, itemCount: 1 },
    { id: "l2", name: "Travel", boosting: false, isDefault: false, itemCount: 3 },
  ];

  const fetchImpl = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    const body = request.body ? await request.json() : null;
    requests.push({ method: request.method, path: pathname, body });
    if (pathname === "/stories" && request.method === "GET") return json(200, page);
    if (pathname === "/stories/today" && request.method === "GET") {
      if (opts.noToday) return json(404, { code: "no_today_story", message: "no automatic story yet" });
      return json(200, storyView);
    }
    if (pathname === "/stories/st-1" && request.method === "GET") return json(200, storyView);
    if (pathname === "/stories/st-1" && request.method === "DELETE") return new Response(null, { status: 204 });
    if (pathname === "/stories/st-1/read" && (request.method === "PUT" || request.method === "DELETE"))
      return new Response(null, { status: 204 });
    if (pathname === "/stories/st-1/rate" && request.method === "POST") return new Response(null, { status: 204 });
    if (pathname === "/stories/st-1/answers" && request.method === "POST")
      return json(200, { correct: true, practiceRecorded: true });
    if (pathname === "/stories/generation" && request.method === "GET") {
      if (opts.noGeneration) return json(404, { code: "not_found", message: "no run yet" });
      if (generation.status === "running" && ++genPolls >= 2) {
        generation = { status: "ready", stage: "saving", attempt: 1, maxAttempts: 2, percent: 100, storyId: "st-1" };
      }
      return json(200, generation);
    }
    if (pathname === "/stories/suggestions" && request.method === "GET") {
      return json(200, { genres: ["diary", "travel", "mystery"], themes: ["school life", "cooking"] });
    }
    if (pathname === "/stories/generate" && request.method === "POST") {
      if (opts.genOutcome === "failed") {
        generation = {
          status: "failed",
          stage: "writing",
          attempt: 2,
          maxAttempts: 2,
          percent: 100,
          message: "Couldn’t write a Story that fits your vocabulary. Try again?",
        };
      } else if (opts.genOutcome === "running") {
        genPolls = 0;
        generation = { status: "running", stage: "writing", attempt: 1, maxAttempts: 2, percent: 40 };
      } else {
        generation = { status: "ready", stage: "saving", attempt: 1, maxAttempts: 1, percent: 100, storyId: "st-1" };
      }
      return json(202, generation);
    }
    if (pathname === "/story-settings" && request.method === "GET") return json(200, settings);
    if (pathname === "/reading-settings" && request.method === "GET") return json(200, readingSettings);
    if (pathname === "/reading-settings" && request.method === "PUT") {
      if (readingPutFailures > 0) {
        readingPutFailures -= 1;
        return json(500, { code: "internal", message: "server exploded" });
      }
      Object.assign(readingSettings, body as Partial<typeof readingSettings>);
      return json(200, readingSettings);
    }
    if (pathname === "/mining/sentences" && request.method === "GET") {
      const entSeq = Number(new URL(request.url).searchParams.get("entSeq"));
      const items = (opts.mined ?? []).filter((m) => m.targets.some((t) => t.entSeq === entSeq));
      return json(200, { items, total: items.length, limit: 50, offset: 0 });
    }
    if (/^\/mining\/sentences\/[^/]+\/voice-clip$/.test(pathname) && request.method === "GET") {
      return new Response(new TextEncoder().encode("voice-clip"), { status: 200, headers: { "Content-Type": "audio/ogg" } });
    }
    if (pathname === "/dictionary/entries/990102" && (opts.deFails ?? 0) < requests.filter((r) => r.path === pathname).length)
      return json(200, { ...MISE_ENTRY, entSeq: 990102, headword: "で", reading: "で", senses: [{ glosses: ["at"], partsOfSpeech: [] }] });
    const entry = pathname.match(/^\/dictionary\/entries\/(\d+)$/)?.[1];
    if (entry === "990101") return json(200, SCHOOL_ENTRY);
    if (entry === "990103") return json(200, MISE_ENTRY);
    if (entry === "1234567") return json(200, { ...SCHOOL_ENTRY, entSeq: 1234567, headword: "がっこうで" });

    if (pathname === "/item-lists" && request.method === "GET") {
      return json(200, { items: itemLists, defaultListId: "l1" });
    }
    if (pathname === "/item-lists" && request.method === "POST") {
      if (opts.createGate) await opts.createGate;
      const name = String((body as { name?: string }).name ?? "");
      if (itemLists.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
        return json(409, { code: "duplicate_name", message: "Another list already has that name." });
      }
      const list = { id: `l${itemLists.length + 1}`, name, boosting: false, isDefault: false, itemCount: 0 };
      itemLists.push(list);
      return json(201, list);
    }
    const listMatch = pathname.match(/^\/item-lists\/([^/]+)\/items$/);
    if (listMatch && itemLists.some((l) => l.id === listMatch[1]) && request.method === "POST") {
      if (opts.addGate) await opts.addGate;
      if (opts.moveGate && listMatch[1] === "l2") await opts.moveGate;
      if (opts.failAdd === listMatch[1]) return json(500, { code: "internal", message: "add exploded" });
      return new Response(null, { status: 204 });
    }
    if (listMatch && request.method === "DELETE") {
      if (opts.failRemove) return json(500, { code: "internal", message: "remove exploded" });
      return new Response(null, { status: 204 });
    }
    if (pathname === "/weak-signals" && request.method === "POST") return new Response(null, { status: 204 });
    if (pathname === "/ai-tasks" && request.method === "GET") {
      return json(200, [
        { task: "story", providerId: "p1" },
        { task: "speech", providerId: opts.speech ? "p1" : null },
      ]);
    }
    const clip = pathname.match(/^\/stories\/st-1\/(title|sentences\/(\d+))\/audio$/);
    if (clip && request.method === "GET") {
      const which = clip[2] ?? "title";
      const override = opts.clip?.[which];
      if (override) return override();
      return new Response(new TextEncoder().encode(which), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
    }

    return json(404, { code: "not_found", message: "not found" });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl });
  return { client, requests };
}

/** Window rectangles `measure` answers with, by testID; a test sets what it needs. */
let rects: Record<string, Rect> = {};

/** What the next ReaderHarness passes the reader for Read Aloud (#143): a fake player, and focus. */
let readerExtras: { createPlayer?: () => ReadAloudPlayer; active?: boolean } = {};

let setSizeFn: ((size: StoryTextSize) => void) | null = null;
const practiceCalls: string[] = [];

/** Captures the text-size setter so tests can change the size like Settings (#50) would. */
function captureSetSize(setSize: (size: StoryTextSize) => void) {
  setSizeFn = setSize;
}

function SizeProbe() {
  const { setSize } = useStoryTextSize();
  captureSetSize(setSize);
  return null;
}

/**
 * The Reader standalone, the way the `/stories/:id` route mounts it (#48 took
 * the reading column out of Stories): `view` from the same hook the route runs,
 * the Story off the fake API's Library page, and a stub host the Back returns
 * to — the Stories suite proves that screen's own markup.
 */
function renderReader(client: ApiClient, language: InterfaceLanguage = "en") {
  return render(
    <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
      <StoryTextSizeProvider>
        <PortalHost />
        <SizeProbe />
        <ReaderHarness client={client} />
      </StoryTextSizeProvider>
    </InterfaceLanguageProvider>,
  );
}

function ReaderHarness({ client }: { client: ApiClient }) {
  const view = useStory(client, 10);
  useEffect(() => {
    // The route opens the Story on the shared view before rendering the
    // Reader — the comprehension questions are view state of the OPEN story.
    void view.openStory("st-1");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open once on mount
  }, []);
  const [backToHost, setBackToHost] = useState(false);
  const story = view.story
    ?? (view.library.status === "ready" ? (view.library.page.items.find((s) => s.id === "st-1") ?? null) : null);
  if (backToHost || story === null) {
    return (
      <View testID="stories-host">
        <Text>Stories</Text>
      </View>
    );
  }
  return (
    <StoryReader
      client={client}
      view={view}
      story={story}
      onBack={() => setBackToHost(true)}
      onPractice={(id) => practiceCalls.push(id)}
      measure={(testID) => rects[testID] ?? null}
      {...readerExtras}
    />
  );
}
/** The Reader opens once the fake Library lands; settle its own fetches too. */
async function openStory(client: ApiClient, language: InterfaceLanguage = "en") {
  renderReader(client, language);
  await screen.findByTestId("back-to-stories");
  // The reader fetches reading settings + Item Lists on mount; give their
  // mocked responses time to land before any tap reads them.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

const token = (sentence: number, index: number) => screen.getByTestId(`token-${sentence}-${index}`);

/**
 * React-fiber helper: the generated DOM carries only resolved CSS, so to see
 * a component's *style prop* (the RN-side declaration, before the host's
 * cascade) tests walk the fiber from a rendered element. RN attaches the
 * fiber to each host element under a `__reactFiber$…` key.
 */
type Fiber = {
  memoizedProps: Record<string, unknown> | null;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  stateNode: unknown;
};

/**
 * The key on a DOM node can point at the previous render's fiber, whose props
 * are stale after a class-only update, so this finds the node in the tree the
 * root currently shows.
 */
function fiberFrom(el: Element): Fiber | null {
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  let top = key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
  if (!top) return null;
  while (top.return) top = top.return;
  const stack: Fiber[] = [(top.stateNode as { current: Fiber }).current];
  while (stack.length > 0) {
    const f = stack.pop()!;
    if (f.stateNode === el) return f;
    if (f.child) stack.push(f.child);
    if (f.sibling) stack.push(f.sibling);
  }
  return null;
}

/**
 * Uniwind classes never reach the jsdom DOM, so mark assertions walk the
 * fiber for the className tokens the shipped components handed to Uniwind.
 */
function fiberClassTokens(el: Element): string[] {
  const out: string[] = [];
  let f = fiberFrom(el);
  while (f) {
    const cn = f.memoizedProps?.className;
    if (typeof cn === "string") out.push(...cn.split(/\s+/));
    f = f.return;
  }
  return out;
}

/** Report a layout to the nearest `onLayout` above a testID'd element (jsdom lays nothing out). */
function layout(testID: string, height: number) {
  let f = fiberFrom(screen.getByTestId(testID));
  while (f && typeof f.memoizedProps?.onLayout !== "function") f = f.return;
  act(() => (f!.memoizedProps!.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { height } } }));
}

/** A promise a test releases by hand. */
function gate() {
  let release = () => {};
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release: () => act(async () => release()) };
}

/** True when the testID'd element or an ancestor/descendant carries the class. */
function hasClass(testID: string, classToken: string): boolean {
  const el = screen.getByTestId(testID);
  for (const node of [el, ...Array.from(el.querySelectorAll("*"))]) {
    if (fiberClassTokens(node).includes(classToken)) return true;
  }
  return false;
}

/** The value the rendered atomic CSS rule (react-native-web's r-* classes)
 * gives `property` for a class starting with `classPrefix`, or null. */
function cssValue(el: HTMLElement, classPrefix: string, property: string): string | null {
  for (const cls of Array.from(el.classList)) {
    if (!cls.startsWith(classPrefix)) continue;
    for (const style of Array.from(document.querySelectorAll("style"))) {
      for (const rule of Array.from((style as HTMLStyleElement).sheet?.cssRules ?? [])) {
        const r = rule as CSSStyleRule;
        const value = r.selectorText === `.${cls}` ? r.style.getPropertyValue(property) : "";
        if (value) return value;
      }
    }
  }
  return null;
}

/** A finger down and up on a token. */
const tap = (sentence: number, index: number) => fireEvent.click(token(sentence, index));
/** A tap on a sentence's punctuation. */
const tapPunctuation = (sentence: number) =>
  fireEvent.click(screen.getByRole("button", { name: `Sentence ${sentence + 1}` }));

/** The panel's pinned-row button, or null when the row does not offer it. */
const pinButton = (name: string) =>
  within(screen.getByTestId("reading-panel")).queryByRole("button", { name }) as HTMLElement | null;
const disabled = (el: HTMLElement | null) => el?.getAttribute("aria-disabled") === "true";
/** Press a panel button once it is enabled. */
async function pressPin(name: string) {
  await waitFor(() => {
    expect(pinButton(name)).not.toBeNull();
    expect(disabled(pinButton(name))).toBe(false);
  });
  await flushPressConfig();
  fireEvent.click(pinButton(name)!);
}
/** The indexes of the pinned tokens of a sentence. */
const pinned = (sentence: number) =>
  Array.from(document.querySelectorAll(`[data-testid^="token-${sentence}-"][aria-selected="true"]`)).map((el) =>
    Number(el.getAttribute("data-testid")!.split("-")[2]),
  );
const selectedSentences = () => [0, 1].filter((i) => fiberClassTokens(screen.getByTestId(`paragraph-${i}`)).includes("bg-selected-sentence"));
const lookupText = () => screen.queryByTestId("panel-lookup")?.textContent ?? "";
const wait = (ms: number) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

const weakSignals = (requests: { path: string; body: unknown }[]) =>
  requests.filter((r) => r.path === "/weak-signals").flatMap((r) => (r.body as { signals: unknown[] }).signals);

let back: FakeBackHandler;

beforeEach(() => {
  back = fakeBackHandler();
  setBackHandlerForTests(back);
});

afterEach(() => {
  setBackHandlerForTests(undefined);
});

// The size store is a module singleton: put it back to the default between
// tests, and clear the Practice spy.
beforeEach(() => {
  practiceCalls.length = 0;
  readerExtras = {};
  rects = {};
  paragraphRenders.length = 0;
  if (setSizeFn) act(() => setSizeFn!("M"));
});

describe("Story reader layout and Story text size (issue #45)", () => {
  it("lays out a 40-character column under a fixed-height Reading Panel at the default size", async () => {
    const { client } = fakeApi();
    await openStory(client);

    const column = await screen.findByTestId("story-column");
    // 40 characters of the default M size (21px), centred (issue #45 wording).
    expect(column.style.width).toBe("840px");
    expect(hasClass("story-column", "text-center")).toBe(true);
    expect(hasClass("story-column", "font-serif")).toBe(true);
    // The panel box is 7 story-text lines tall, as wide as the column, and
    // never depends on content.
    const panel = screen.getByTestId("reading-panel");
    expect(panel.style.height).toBe("147px");
    expect(panel.style.width).toBe("840px");

    tap(0, 0);
    expect(screen.getByTestId("reading-panel").style.height).toBe("147px");
  });

  it("scales the column and the panel with the saved Story text size", async () => {
    const { client } = fakeApi();
    await openStory(client);
    await screen.findByTestId("story-column");

    act(() => {
      setSizeFn?.("XL");
    });
    expect(screen.getByTestId("story-column").style.width).toBe("1120px"); // 40 x 28
    expect(screen.getByTestId("reading-panel").style.height).toBe("196px"); // 7 x 28
    expect(screen.getByTestId("reading-panel").style.width).toBe("1120px");

    act(() => {
      setSizeFn?.("S");
    });
    expect(screen.getByTestId("story-column").style.width).toBe("720px"); // 40 x 18
    expect(screen.getByTestId("reading-panel").style.height).toBe("126px"); // 7 x 18
    expect(screen.getByTestId("reading-panel").style.width).toBe("720px");
  });

  // jsdom ignores className, so the reading's size is read off its real style.
  it("sizes the furigana from the Story text size, in a line tall enough not to clip", async () => {
    const { client } = fakeApi();
    await openStory(client);
    await screen.findByTestId("story-column");

    for (const [size, fontPx] of [["S", 9], ["M", 10.5], ["L", 12], ["XL", 14]] as const) {
      act(() => {
        setSizeFn?.(size);
      });
      const reading = screen.getByTestId("furigana-1-2");
      expect.soft(reading.style.fontSize, `${size} font size`).toBe(`${fontPx}px`);
      const linePx = parseFloat(reading.style.lineHeight);
      expect.soft(linePx, `${size} line height over font size`).toBeGreaterThan(fontPx);
      // A word without furigana reserves the same height, so baselines stay level.
      const slot = token(1, 0).firstElementChild as HTMLElement;
      expect.soft(parseFloat(slot.style.height), `${size} empty slot`).toBeCloseTo(linePx);
    }
  });

  it("remembers the Story text size on this device", async () => {
    const { client } = fakeApi();
    await openStory(client);

    act(() => {
      setSizeFn?.("L");
    });
    await waitFor(() => expect(secure.get("vjt.storyTextSize")).toBe("L"));
  });

  it("the footer marks the Story read, undoes it, rates it and opens Practice", async () => {
    const { client, requests } = fakeApi();
    await openStory(client);

    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === "PUT" && r.path === "/stories/st-1/read")).toBe(true),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Unmark read" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Unmark read" }));
    await waitFor(() =>
      expect(requests.some((r) => r.method === "DELETE" && r.path === "/stories/st-1/read")).toBe(true),
    );

    // Ratings are disabled while a save is in flight (the `view.pending` guard), so
    // wait for the unmark to finish before pressing the thumb.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Rate up" }).getAttribute("aria-disabled")).not.toBe("true"),
    );
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Rate up" }));
    await waitFor(() =>
      expect(requests.find((r) => r.path === "/stories/st-1/rate")?.body).toBe("up"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Practice this Story" }));
    expect(practiceCalls).toEqual(["st-1"]);
  });

  it("prev/next Story walk the Library newest-first", async () => {
    const { client } = fakeApi();
    await openStory(client);

    const next = screen.getByRole("button", { name: "Next story" });
    expect(screen.getByRole("button", { name: "Previous story" }).getAttribute("aria-disabled")).toBe("true");

    await flushPressConfig();
    fireEvent.click(next);
    expect(await screen.findByText("Weekend in Kyoto")).toBeTruthy();

    const previous = screen.getByRole("button", { name: "Previous story" });
    expect(previous.getAttribute("aria-disabled")).not.toBe("true");
    await flushPressConfig();
    fireEvent.click(previous);
    expect(await screen.findByText("A Day at School")).toBeTruthy();
  });
});

describe("Story reader tap to select (mobile)", () => {
  const PHRASE = [{ start: 0, end: 5, entSeq: 1234567, ja: "がっこうで", en: "at school" }];
  const count = (requests: { path: string }[], path: string) => requests.filter((r) => r.path === path).length;

  it("in ja-furigana the Word meaning row shows the Japanese Part of Speech, its reading over the word", async () => {
    const { client } = fakeApi();
    await openStory(client, "ja-furigana");

    tap(0, 0);
    const partOfSpeech = await screen.findByTestId("panel-part-of-speech");
    // The furigana row hands assistive tech the plain word, and draws the reading over it.
    expect(partOfSpeech.getAttribute("aria-label")).toBe("名詞");
    expect(within(partOfSpeech).getByTestId("furigana-reading").textContent).toBe("めいし");
  });

  it("a tap pins the word: its Lookup and the button row stay after the finger lifts", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const panel = screen.getByTestId("reading-panel");

    fireEvent.mouseDown(token(0, 0));
    // Nothing is selected until the finger lifts.
    expect(within(panel).queryByText("Word meaning")).toBeNull();
    fireEvent.mouseUp(token(0, 0));
    tap(0, 0);

    expect(within(panel).getByText("Word meaning")).toBeTruthy();
    await waitFor(() => expect(within(panel).getByTestId("pitch-graph")).toBeTruthy());
    expect(within(panel).getByTestId("panel-part-of-speech").textContent).toBe("Noun");
    expect(within(panel).getByText("SRS 4")).toBeTruthy();
    expect(pinned(0)).toEqual([0]);
    expect(token(0, 0).getAttribute("aria-label")).toBe("がっこう");
    expect(token(0, 0).getAttribute("role") ?? token(0, 0).tagName.toLowerCase()).toBe("button");
    // The row takes the Sentence Translation's place, outside the scroll container.
    expect(within(panel).queryByRole("button", { name: "Sentence Translation" })).toBeNull();
    expect(within(screen.getByTestId("panel-scroll")).queryByRole("button", { name: "Save" })).toBeNull();
    expect(pinButton("Save")).not.toBeNull();
    expect(pinButton("Grammar")).toBeNull();
  });

  it("tapping again steps from the Phrase to the word and then to the sentence", async () => {
    const { client, requests } = fakeApi({ phrases: PHRASE });
    await openStory(client);

    tap(0, 0);
    expect(pinned(0)).toEqual([0, 1]);
    await waitFor(() => expect(lookupText()).toContain("がっこうで"));
    tap(0, 0);
    expect(pinned(0)).toEqual([0]);
    await waitFor(() => expect(lookupText()).toContain("school"));
    expect(lookupText()).not.toContain("がっこうで");
    tap(0, 0);
    expect(pinned(0)).toEqual([]);
    expect(screen.queryByTestId("panel-lookup")).toBeNull();
    expect(selectedSentences()).toEqual([0]);
    // Each entry was asked for once.
    expect(count(requests, "/dictionary/entries/1234567")).toBe(1);
    expect(count(requests, "/dictionary/entries/990101")).toBe(1);
  });

  it("a Phrase whose tokens are all Known still shows the Phrase's Lookup (issue #97)", async () => {
    const { client } = fakeApi({ phrases: PHRASE, allKnownPhrase: true });
    await openStory(client);

    tap(0, 1); // で: a Known token of the Phrase
    await waitFor(() => expect(lookupText()).toContain("がっこうで"));
  });

  it("× and punctuation drop the pin and keep or take the sentence", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tap(0, 0);
    await pressPin("Close lookup");
    expect(pinned(0)).toEqual([]);
    expect(selectedSentences()).toEqual([0]);
    expect(screen.getByRole("button", { name: "Sentence Translation" })).toBeTruthy();

    tap(0, 0);
    tapPunctuation(1);
    expect(pinned(0)).toEqual([]);
    expect(selectedSentences()).toEqual([1]);
    expect(screen.getByTestId("panel-scroll").textContent).toContain("I went to the shop.");

    // The paragraph's own space does the same.
    tap(1, 0);
    fireEvent.click(screen.getByTestId("paragraph-0"));
    expect(pinned(1)).toEqual([]);
    expect(selectedSentences()).toEqual([0]);
  });

  it("a swipe the ScrollView takes over selects nothing", async () => {
    const { client } = fakeApi();
    await openStory(client);

    // A browser sends no click after a scroll, and the finger-down alone does nothing.
    fireEvent.mouseDown(token(0, 0));
    fireEvent.scroll(screen.getByTestId("story-scroll"));
    fireEvent.mouseUp(token(0, 0));
    expect(pinned(0)).toEqual([]);

    // A terminated responder swallows even a click that does arrive; in
    // react-native-web a text selection is the termination that does this.
    fireEvent.mouseDown(token(0, 0));
    const range = document.createRange();
    range.selectNodeContents(token(0, 0).children[1].firstChild as Node);
    window.getSelection()!.addRange(range);
    fireEvent(document, new Event("selectionchange"));
    fireEvent.mouseUp(token(0, 0));
    fireEvent.click(token(0, 0));
    window.getSelection()!.removeAllRanges();
    expect(pinned(0)).toEqual([]);
    expect(selectedSentences()).toEqual([]);
  });

  it("‹ › move a unit at a time, cross sentences and stop at the Story's ends", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tap(0, 0);
    expect(disabled(pinButton("Previous word"))).toBe(true);
    await pressPin("Next word"); // で
    expect(pinned(0)).toEqual([1]);
    await pressPin("Next word"); // しました, under the Grammar Span; べんきょう has nothing to show
    expect(pinned(0)).toEqual([3]);
    await pressPin("Next word");
    expect(pinned(1)).toEqual([0]);
    expect(selectedSentences()).toEqual([1]);
    await pressPin("Next word"); // に いきました, one Grammar Span
    expect(pinned(1)).toEqual([1, 2]);
    expect(disabled(pinButton("Next word"))).toBe(true);
    await pressPin("Previous word");
    await pressPin("Previous word");
    expect(pinned(0)).toEqual([3]);
    expect(selectedSentences()).toEqual([0]);
  });

  it("stepping scrolls the word into view only when it is outside the story area", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const scroller = screen.getByTestId("story-scroll");
    const scroll = vi.fn();
    Object.assign(scroller, { scroll });
    Object.defineProperty(scroller, "scrollTop", { value: 50, configurable: true });
    fireEvent.scroll(scroller);
    rects = {
      "story-scroll": { x: 0, y: 100, width: 400, height: 300 },
      "token-0-1": { x: 0, y: 200, width: 20, height: 40 },
      "token-0-3": { x: 0, y: 500, width: 20, height: 40 },
      "token-0-0": { x: 0, y: 90, width: 20, height: 40 },
    };

    tap(0, 0);
    await pressPin("Next word"); // visible
    expect(scroll).not.toHaveBeenCalled();
    await pressPin("Next word"); // below: 540 is 164 past 400 - 24
    expect(scroll.mock.calls.at(-1)?.[0]).toMatchObject({ top: 214 });
    await pressPin("Previous word");
    await pressPin("Previous word"); // above: 90 is 34 short of 100 + 24
    expect(scroll.mock.calls.at(-1)?.[0]).toMatchObject({ top: 16 });
  });

  it("a punctuation token selects its sentence, as a gap does", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const stop = token(1, 3);
    expect(stop.getAttribute("aria-label")).toBe("Sentence 2");

    tap(0, 0);
    fireEvent.click(stop);
    expect(pinned(1)).toEqual([]);
    expect(pinned(0)).toEqual([]);
    expect(selectedSentences()).toEqual([1]);
    expect(screen.queryByTestId("panel-lookup")).toBeNull();
  });

  it("a word with nothing to show selects its sentence", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tap(1, 0);
    tap(0, 2); // べんきょう
    expect(pinned(0)).toEqual([]);
    expect(pinned(1)).toEqual([]);
    expect(selectedSentences()).toEqual([0]);
    expect(screen.queryByTestId("panel-lookup")).toBeNull();
  });

  it("a hint-only particle shows its hint, with nothing to open, save or signal", async () => {
    const { client, requests } = fakeApi({ hint: true });
    await openStory(client);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      tap(0, 2);
      expect(pinned(0)).toEqual([2]);
      expect(lookupText()).toContain("marks the topic");
      expect(disabled(pinButton("Dictionary"))).toBe(true);
      expect(disabled(pinButton("Save"))).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PIN_SIGNAL_MS + 100);
      });
      expect(weakSignals(requests)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pinning a word whose Lookup failed fetches it again", async () => {
    const { client, requests } = fakeApi({ deFails: 1 });
    await openStory(client);

    tap(0, 1);
    await waitFor(() => expect(lookupText()).toContain("Could not look that up."));
    tap(0, 0);
    tap(0, 1);
    await waitFor(() => expect(lookupText()).toContain("at"));
    expect(lookupText()).not.toContain("Could not");
    expect(count(requests, "/dictionary/entries/990102")).toBe(2);
  });

  it("the Lookup's Retry is a full-size target whose drawn label is not read twice", async () => {
    const { client } = fakeApi({ deFails: 1 });
    await openStory(client, "ja-furigana");

    tap(0, 1);
    const retry = await screen.findByRole("button", { name: translatePlain("ja-furigana", "common.retry") });
    expect(getComputedStyle(retry).minHeight).toBe("44px");
    expect(getComputedStyle(retry).minWidth).toBe("44px");
    expect(getComputedStyle(retry).alignItems).toBe("center");
    expect(getComputedStyle(retry).justifyContent).toBe("center");
    expect(retry.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("tints a pressed word, and dims one whose own background hides the tint", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const classes = (s: number, i: number) => fiberClassTokens(token(s, i));

    expect(classes(0, 0)).toContain("active:bg-muted");
    expect(classes(0, 0)).not.toContain("active:opacity-80");
    expect(classes(1, 1)).toContain("active:bg-muted"); // under a Grammar Span
    expect(classes(1, 1)).toContain("active:opacity-80");
    tap(0, 0);
    expect(classes(0, 0)).toContain("active:opacity-80");
  });

  it("another Story opens at its top", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const scroll = vi.fn();
    Object.assign(screen.getByTestId("story-scroll"), { scroll });

    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Next story" }));
    expect(scroll.mock.calls.at(-1)?.[0]).toMatchObject({ top: 0, behavior: "auto" });
  });

  it("stepping keeps the word clear of the Save bar while it shows", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const scroller = screen.getByTestId("story-scroll");
    // The last lines can always scroll clear of the bar.
    expect(getComputedStyle(scroller.firstElementChild!).paddingBottom).toBe("80px");
    const scroll = vi.fn();
    Object.assign(scroller, { scroll });
    rects = {
      "story-scroll": { x: 0, y: 100, width: 400, height: 300 },
      "token-0-1": { x: 0, y: 300, width: 20, height: 40 },
    };

    tap(0, 0);
    await pressPin("Save");
    await screen.findByTestId("save-note");
    layout("save-bar", 60);
    await pressPin("Next word"); // 340 is 32 past 400 - 68 - 24
    expect(scroll.mock.calls.at(-1)?.[0]).toMatchObject({ top: 32 });
  });

  it("highlights the selected paragraph, and marks the pinned words over their grammar highlighter", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const word = () => token(1, 1).children[1] as Element;

    expect(selectedSentences()).toEqual([]);
    expect(fiberClassTokens(word())).toContain("bg-grammar");
    tap(1, 1);
    expect(selectedSentences()).toEqual([1]);
    for (const index of [1, 2]) {
      expect(hasClass(`token-1-${index}`, "bg-primary")).toBe(true);
      expect(hasClass(`token-1-${index}`, "text-primary-foreground")).toBe(true);
      expect(hasClass(`token-1-${index}`, "bg-grammar")).toBe(false);
    }
    // The reading stays clear of the block.
    expect(fiberClassTokens(screen.getByTestId("furigana-1-2"))).not.toContain("bg-primary");
    const own = ownClassTokens(token(1, 1).children[1] as Element, isTokenColumn);
    expect(own.filter((c) => c === "text-foreground" || c === "text-primary-foreground")).toEqual([
      "text-primary-foreground",
    ]);
    expect(hasClass("token-1-0", "bg-primary")).toBe(false);
  });

  it("re-renders only the paragraphs whose selection or pin changed", async () => {
    const { client } = fakeApi();
    await openStory(client);
    tap(0, 0);
    await waitFor(() => expect(lookupText()).toContain("school"));

    paragraphRenders.length = 0;
    tap(0, 1);
    await wait(30);
    expect(new Set(paragraphRenders)).toEqual(new Set(["がっこうでべんきょうしました。"]));
  });

  it("Grammar opens the Grammar Span window without any fetch and signals its Grammar Point at once", async () => {
    const { client, requests } = fakeApi();
    await openStory(client);

    tap(0, 3); // しました — inside ～てしまう, no dictionary link
    expect(lookupText()).toContain("～てしまう");
    expect(disabled(pinButton("Dictionary"))).toBe(true);
    await pressPin("Grammar");

    const win = await screen.findByTestId("grammar-window");
    expect(within(win).getByText("completing something; unfortunately doing")).toBeTruthy();
    expect(requests.some((r) => r.path.startsWith("/grammar/points/"))).toBe(false);
    expect(requests.some((r) => r.path.startsWith("/dictionary/"))).toBe(false);
    await waitFor(() => expect(weakSignals(requests)).toEqual([{ itemKind: "grammar", itemRef: "12", reason: "lookup" }]));
  });

  it("Dictionary opens the entry window with senses, JLPT and the pitch caption", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tap(1, 0); // みせ
    await pressPin("Dictionary");

    const win = await screen.findByTestId("dictionary-window");
    expect(within(win).getByText("店")).toBeTruthy();
    expect(within(win).getByText("Noun")).toBeTruthy();
    expect(within(win).getByText("shop")).toBeTruthy();
    expect(within(win).getByText("store")).toBeTruthy();
    expect(within(win).getByText("N5")).toBeTruthy();
    expect(within(win).getByText(/heiban \(flat\)/)).toBeTruthy();
    expect(within(win).getByTestId("pitch-graph")).toBeTruthy();
  });

  it("Dictionary opens the Phrase's entry from a pinned Phrase, the word's own from a pinned word (issue #97)", async () => {
    const { client } = fakeApi({ phrases: PHRASE });
    await openStory(client);

    tap(0, 0);
    await pressPin("Dictionary");
    expect((await screen.findByTestId("dictionary-window")).textContent).toContain("がっこうで");
    fireEvent.click(screen.getByLabelText("Close"));
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());

    tap(0, 0);
    await pressPin("Dictionary");
    const own = await screen.findByTestId("dictionary-window");
    expect(own.textContent).toContain("学校");
    expect(own.textContent).not.toContain("がっこうで");
  });

  it("shows loading, then the failure with a Retry that fetches again", async () => {
    const { client, requests } = fakeApi({ deFails: 1 });
    await openStory(client);

    tap(0, 1);
    expect(lookupText()).toBe("Looking up…");
    expect(disabled(pinButton("Dictionary"))).toBe(true);
    await waitFor(() => expect(lookupText()).toContain("Could not look that up."));
    expect(disabled(pinButton("Dictionary"))).toBe(true);
    expect(count(requests, "/dictionary/entries/990102")).toBe(1);

    fireEvent.click(within(screen.getByTestId("panel-lookup")).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(lookupText()).toContain("at"));
    expect(lookupText()).not.toContain("Could not");
    expect(count(requests, "/dictionary/entries/990102")).toBe(2);
    expect(disabled(pinButton("Dictionary"))).toBe(false);
  });

  it("closing a Dictionary window keeps the entry cached — × and Back alike", async () => {
    const { client, requests } = fakeApi();
    await openStory(client);

    tap(0, 0);
    await pressPin("Dictionary");
    fireEvent.click(await screen.findByLabelText("Close"));
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());
    await pressPin("Dictionary");
    await screen.findByTestId("dictionary-window");
    back.press();
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());
    expect(count(requests, "/dictionary/entries/990101")).toBe(1);
    expect(pinned(0)).toEqual([0]);
  });

  it("the Dictionary Entry window lists the word's Mined Sentences with the Target Word highlighted (issue 151)", async () => {
    const { client } = fakeApi({ mined: [MINED_MISE] });
    await openStory(client);

    tap(1, 0); // みせ
    await pressPin("Dictionary");

    const win = await screen.findByTestId("dictionary-window");
    const section = await within(win).findByTestId("mined-sentences");
    expect(within(section).getByText("Mined Sentences")).toBeTruthy();
    expect(within(section).getByTestId("mined-target").textContent).toBe("店");
    expect(section.textContent).toContain("Source: Yakuza 0");
  });

  it("a word with no Mined Sentences shows no section in its Dictionary Entry, and the Lookup asks for none (issue 151)", async () => {
    const { client, requests } = fakeApi({ mined: [] });
    await openStory(client);

    tap(1, 0); // みせ
    expect(requests.some((r) => r.path === "/mining/sentences")).toBe(false);
    await pressPin("Dictionary");

    const win = await screen.findByTestId("dictionary-window");
    await waitFor(() => expect(requests.filter((r) => r.path === "/mining/sentences")).toHaveLength(1));
    await waitFor(() => expect(within(win).queryByTestId("mined-sentences")).toBeNull());
    expect(win.textContent).not.toContain("Mined");
  });

  it("answers a comprehension question once and locks the buttons", async () => {
    const { client, requests } = fakeApi();
    await openStory(client);

    fireEvent.click(screen.getByRole("button", { name: "Answer 1: がっこう" }));
    expect(await screen.findByText("Correct.")).toBeTruthy();
    await waitFor(() =>
      expect(requests.some((r) => r.method === "POST" && r.path === "/stories/st-1/answers")).toBe(true),
    );
    expect(requests.find((r) => r.path === "/stories/st-1/answers")?.body).toEqual({
      questionIndex: 0,
      answerIndex: 0,
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Answer 2: いえ" }).getAttribute("aria-disabled")).toBe("true"));
  });
});

describe("Story reader Save and Change list (mobile)", () => {
  const writes = (requests: { method: string; path: string; body: unknown }[]) =>
    requests.filter((r) => r.path.startsWith("/item-lists") && r.method !== "GET").map((r) => `${r.method} ${r.path}`);
  const note = () => screen.findByTestId("save-note");

  async function saveWord(opts: Parameters<typeof fakeApi>[0] = {}, language: InterfaceLanguage = "en") {
    const api = fakeApi(opts);
    await openStory(api.client, language);
    tap(0, 0);
    await pressPin("Save");
    return api;
  }
  async function changeList() {
    await waitFor(() => expect(screen.getByRole("button", { name: "Change list" })).toBeTruthy());
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Change list" }));
    await screen.findByTestId("create-list");
    await flushPressConfig();
  }

  it("Save files the word into the Default List and says so in a bar with Change list", async () => {
    const { requests } = await saveWord();

    expect((await note()).textContent).toBe("Saved to Saved.Change list");
    expect((await note()).closest('[role="status"]')).not.toBeNull();
    expect(requests.find((r) => r.path === "/item-lists/l1/items")?.body).toEqual({
      itemKind: "vocabulary",
      itemRef: "990101",
    });
  });

  it("Save files a pinned Grammar Span's Grammar Point and a pinned Phrase's entry", async () => {
    const { client, requests } = fakeApi({
      phrases: [{ start: 0, end: 5, entSeq: 1234567, ja: "がっこうで", en: "at school" }],
    });
    await openStory(client);
    const bodies = () => requests.filter((r) => r.method === "POST" && r.path === "/item-lists/l1/items").map((r) => r.body);

    tap(0, 3);
    await pressPin("Save");
    await waitFor(() => expect(bodies()).toEqual([{ itemKind: "grammar", itemRef: "12" }]));
    tap(0, 0);
    await pressPin("Save");
    await waitFor(() => expect(bodies()[1]).toEqual({ itemKind: "vocabulary", itemRef: "1234567" }));
  });

  it("Change list moves the saved item, not whatever is pinned later: add first, then remove", async () => {
    const { requests } = await saveWord();
    await note();
    tap(1, 0);
    await changeList();
    // Every list but the one it is in.
    expect(screen.queryByTestId("save-list-l1")).toBeNull();
    fireEvent.click(screen.getByTestId("save-list-l2"));

    await waitFor(() => expect(screen.queryByTestId("create-list")).toBeNull());
    expect(writes(requests)).toEqual([
      "POST /item-lists/l1/items",
      "POST /item-lists/l2/items",
      "DELETE /item-lists/l1/items",
    ]);
    expect(requests.find((r) => r.path === "/item-lists/l2/items")?.body).toEqual({
      itemKind: "vocabulary",
      itemRef: "990101",
    });
    expect((await note()).textContent).toBe("Saved to Travel.Change list");
  });

  it("creates a new list and only then moves into it", async () => {
    const { requests } = await saveWord();
    await note();
    await changeList();
    fireEvent.change(screen.getByPlaceholderText("New list name"), { target: { value: "Food" } });
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Create a new list and move" }));

    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toBe("Saved to Food.Change list"));
    expect(writes(requests)).toEqual([
      "POST /item-lists/l1/items",
      "POST /item-lists",
      "POST /item-lists/l3/items",
      "DELETE /item-lists/l1/items",
    ]);
  });

  it("a failed add removes nothing and the sheet says why", async () => {
    const { requests } = await saveWord({ failAdd: "l2" });
    await note();
    await changeList();
    fireEvent.click(screen.getByTestId("save-list-l2"));

    expect((await screen.findByRole("alert")).textContent).toContain("add exploded");
    expect(screen.getByTestId("create-list")).toBeTruthy();
    expect(requests.some((r) => r.method === "DELETE")).toBe(false);
  });

  async function closeSheet() {
    fireEvent.click(screen.getByTestId("sheet-close"));
    await waitFor(() => expect(screen.queryByTestId("create-list")).toBeNull());
  }
  async function createList(name: string) {
    fireEvent.change(screen.getByPlaceholderText("New list name"), { target: { value: name } });
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Create a new list and move" }));
  }

  it("a move that fails after the sheet was closed says so in the bar", async () => {
    const move = gate();
    await saveWord({ failAdd: "l2", moveGate: move.promise });
    await note();
    await changeList();
    fireEvent.click(screen.getByTestId("save-list-l2"));
    await closeSheet();
    await move.release();

    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toContain("add exploded"));
  });

  it("a move that succeeds closes a sheet reopened meanwhile, which still names the old list", async () => {
    const move = gate();
    const { requests } = await saveWord({ moveGate: move.promise });
    await note();
    await changeList();
    fireEvent.click(screen.getByTestId("save-list-l2"));
    await closeSheet();
    await changeList();
    await move.release();

    await waitFor(() => expect(screen.queryByTestId("create-list")).toBeNull());
    expect((await note()).textContent).toBe("Saved to Travel.Change list");
    // Opened afresh, the sheet moves the item out of the list it is now in.
    await changeList();
    expect(screen.queryByTestId("save-list-l2")).toBeNull();
    fireEvent.click(screen.getByTestId("save-list-l1"));
    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toBe("Saved to Saved.Change list"));
    expect(writes(requests).at(-1)).toBe("DELETE /item-lists/l2/items");
  });

  it("a create that fails after the sheet was closed says so in the bar", async () => {
    const create = gate();
    await saveWord({ createGate: create.promise });
    await note();
    await changeList();
    await createList("Travel"); // taken
    await closeSheet();
    await create.release();

    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toContain("Another list already has that name."));
  });

  it("a Story change while the new list is created offers no Change list", async () => {
    const create = gate();
    const { requests } = await saveWord({ createGate: create.promise });
    await note();
    await changeList();
    await createList("Food");
    await closeSheet();
    fireEvent.click(screen.getByRole("button", { name: "Next story" }));
    await create.release();

    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toBe("Saved to Food."));
    expect(screen.queryByRole("button", { name: "Change list" })).toBeNull();
    expect(writes(requests)).toContain("DELETE /item-lists/l1/items");
  });

  it("marks the Default List in the sheet", async () => {
    await saveWord();
    await note();
    await changeList();
    expect(screen.getByTestId("save-list-l2").textContent).toBe("Travel");
    fireEvent.click(screen.getByTestId("save-list-l2"));
    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toBe("Saved to Travel.Change list"));
    await changeList();
    expect(screen.getByTestId("save-list-l1").textContent).toBe("Saveddefault");
  });

  it("the drawn Change list label is not read twice", async () => {
    const { client } = fakeApi();
    await openStory(client, "ja-furigana");
    tap(0, 0);
    await pressPin(translatePlain("ja-furigana", "reader.menu.save"));

    const change = await screen.findByRole("button", { name: translatePlain("ja-furigana", "mobile.readerChangeList") });
    expect(change.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it("a failed removal says the item is now in both lists", async () => {
    await saveWord({ failRemove: true });
    await note();
    await changeList();
    fireEvent.click(screen.getByTestId("save-list-l2"));

    await waitFor(() => expect(screen.getByTestId("save-note").textContent).toContain("now in both Saved and Travel"));
    expect(screen.getByTestId("save-note").textContent).toContain("remove exploded");
    expect(screen.queryByRole("button", { name: "Change list" })).toBeNull();
    expect(screen.queryByTestId("create-list")).toBeNull();
  });

  it("a failed Save shows in the bar without Change list, and the bar fades", async () => {
    const timeouts = vi.spyOn(globalThis, "setTimeout");
    try {
      await saveWord({ failAdd: "l1" });
      expect((await note()).textContent).toContain("add exploded");
      expect(screen.queryByRole("button", { name: "Change list" })).toBeNull();
      const fade = timeouts.mock.calls.find(([, ms]) => ms === 8000);
      expect(fade).toBeDefined();
      act(() => (fade![0] as () => void)());
      expect(screen.queryByTestId("save-note")).toBeNull();
    } finally {
      timeouts.mockRestore();
    }
  });

  it("a Save finishing after the Story changed offers no Change list", async () => {
    let release = () => {};
    const addGate = new Promise<void>((r) => {
      release = r;
    });
    await saveWord({ addGate });
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Next story" }));
    expect(screen.queryByTestId("save-note")).toBeNull();
    act(() => release());

    expect((await note()).textContent).toBe("Saved to Saved.");
    expect(screen.queryByRole("button", { name: "Change list" })).toBeNull();
  });
});

describe("Story reader Weak Signals (mobile)", () => {
  const lookups = (requests: { path: string; body: unknown }[]) =>
    (weakSignals(requests) as { itemRef: string; reason: string }[]).filter((s) => s.reason === "lookup").map((s) => s.itemRef);

  async function open() {
    const api = fakeApi();
    await openStory(api.client);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    return api;
  }
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  afterEach(() => vi.useRealTimers());

  it("signals a unit that stayed pinned, not one that was re-pinned in time", async () => {
    const { requests } = await open();

    tap(0, 0);
    await advance(PIN_SIGNAL_MS - 200);
    expect(lookups(requests)).toEqual([]);
    tap(1, 0);
    await advance(PIN_SIGNAL_MS + 100);
    await waitFor(() => expect(lookups(requests)).toEqual(["990103"]));
  });

  it("signals each Item once per opened Story, and again in the next Story", async () => {
    const { requests } = await open();

    tap(0, 0);
    await advance(PIN_SIGNAL_MS + 100);
    tap(1, 0);
    await advance(PIN_SIGNAL_MS + 100);
    tap(0, 0);
    await advance(PIN_SIGNAL_MS + 100);
    await waitFor(() => expect(lookups(requests)).toEqual(["990101", "990103"]));

    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Next story" }));
    tap(0, 0);
    await advance(PIN_SIGNAL_MS + 100);
    await waitFor(() => expect(lookups(requests)).toEqual(["990101", "990103", "990101"]));
  });

  it("opening Dictionary signals at once", async () => {
    const { requests } = await open();

    tap(0, 0);
    await pressPin("Dictionary");
    await waitFor(() => expect(lookups(requests)).toEqual(["990101"]));
    await advance(PIN_SIGNAL_MS + 100);
    expect(lookups(requests)).toEqual(["990101"]);
  });
});

describe("Reading Panel (mobile)", () => {
  it("revealing the blurred translation saves the preference and signals the Focus Set", async () => {
    const { client, requests } = fakeApi();
    await openStory(client);

    tapPunctuation(0);
    const translation = await screen.findByLabelText("Sentence Translation");
    expect(screen.getByText("Translation hidden — tap to show")).toBeTruthy();

    fireEvent.click(translation);

    await waitFor(() => expect(requests.some((r) => r.method === "PUT" && r.path === "/reading-settings")).toBe(true));
    // The hold threshold is left out, so the server keeps the stored one.
    expect(requests.find((r) => r.method === "PUT" && r.path === "/reading-settings")?.body).toEqual({
      blurTranslation: false,
    });
    await waitFor(() => expect(screen.queryByText("Translation hidden — tap to show")).toBeNull());
    await waitFor(() => expect(weakSignals(requests)).toEqual([
      { itemKind: "vocabulary", itemRef: "990101", reason: "translation_unblur" },
      { itemKind: "grammar", itemRef: "12", reason: "translation_unblur" },
    ]));
  });

  it("a failed blur save says so and keeps the translation hidden", async () => {
    const { client } = fakeApi({ failReadingPut: true });
    await openStory(client);

    tapPunctuation(0);
    fireEvent.click(await screen.findByLabelText("Sentence Translation"));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/server exploded/)).toBeTruthy();
    expect(screen.getByText("Translation hidden — tap to show")).toBeTruthy();
    // The message is not the whole answer: an explicit Retry sits beside it.
    expect(screen.getByTestId("blur-retry")).toBeTruthy();
  });

  it("Retry after a failed blur save sends the save again and clears the message", async () => {
    const { client, requests } = fakeApi({ failReadingPut: 1 });
    await openStory(client);

    tapPunctuation(0);
    fireEvent.click(await screen.findByLabelText("Sentence Translation"));
    expect(await screen.findByRole("alert")).toBeTruthy();

    const puts = () => requests.filter((r) => r.method === "PUT" && r.path === "/reading-settings").length;
    const before = puts();
    fireEvent.click(screen.getByTestId("blur-retry"));

    await waitFor(() => expect(puts()).toBe(before + 1));
    // The retry clears the failure the moment it starts, and this one worked:
    // the note goes away and the preference is saved.
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Translation hidden — tap to show")).toBeNull());
    expect(requests.filter((r) => r.method === "PUT" && r.path === "/reading-settings").at(-1)?.body).toEqual({
      blurTranslation: false,
    });
  });
});

describe("Reading Panel placement and modes (review fixes)", () => {
  describe("the selected sentence", () => {
    /** The panel's sentence row, with the first sentence selected: べんきょう (reading 勉強) is its third word. */
    async function selectFirst() {
      const { client } = fakeApi();
      await openStory(client);
      tapPunctuation(0);
      return screen.getByTestId("panel-sentence");
    }

    it("lays the panel sentence out as a column per word, each reading over its own word", async () => {
      const row = await selectFirst();
      const columns = Array.from(row.children) as HTMLElement[];
      // The last one holds the word and the 。 the tokeniser left out.
      expect.soft(columns.map((c) => c.textContent)).toEqual(["がっこう", "で", "勉強べんきょう", "しましたしました。"]);
      expect.soft(row.textContent).not.toContain("\n");

      const reading = within(row).queryByTestId("panel-furigana-2");
      expect.soft(reading?.textContent).toBe("勉強");
      expect.soft(columns[2]?.firstElementChild).toBe(reading);
      expect.soft(columns[2]?.lastElementChild?.textContent).toBe("べんきょう");
      // A word without furigana keeps an empty slot of the reading's height.
      expect.soft(columns[1]?.children).toHaveLength(2);
      expect.soft((columns[1]?.firstElementChild as HTMLElement | null)?.style.height).toBe("12.6px");
    });

    // The row wraps between its children only, so a mark inside one cannot start a line.
    it("keeps the 。 on the same line as the word before it", async () => {
      const row = await selectFirst();
      const stop = within(row).getByText("。");
      const group = stop.parentElement!;
      expect.soft(group).not.toBe(row);
      expect.soft(group.parentElement).toBe(row);
      expect.soft(Array.from(group.children).map((c) => c.textContent)).toEqual(["しましたしました", "。"]);
      expect.soft(cssValue(group, "r-flexDirection", "flex-direction")).toBe("row");
      expect.soft(cssValue(group, "r-alignItems", "align-items")).toBe("flex-end");
      expect.soft(cssValue(group, "r-flexWrap", "flex-wrap")).not.toBe("wrap");
    });

    it("sizes the panel sentence's words and readings inline, from the Story text size", async () => {
      const row = await selectFirst();
      for (const [size, fontPx, readingPx] of [["M", 21, 10.5], ["XL", 28, 14]] as const) {
        act(() => {
          setSizeFn?.(size);
        });
        const reading = within(row).queryByTestId("panel-furigana-2");
        expect.soft(reading?.style.fontSize, `${size} reading size`).toBe(`${readingPx}px`);
        expect.soft(parseFloat(reading?.style.lineHeight ?? ""), `${size} reading line`).toBeCloseTo(readingPx * 1.2);
        for (const text of ["べんきょう", "。"]) {
          const word = within(row).queryByText(text);
          expect.soft(word?.style.fontSize, `${size} ${text} size`).toBe(`${fontPx}px`);
          expect.soft(word?.style.lineHeight, `${size} ${text} line`).not.toBe("");
          expect.soft(word ? fiberClassTokens(word) : [], `${size} ${text} colour`).toContain("text-foreground");
        }
      }
    });

    it("wraps the panel sentence's columns, left aligned on their baseline", async () => {
      const row = await selectFirst();
      expect.soft(cssValue(row, "r-flexDirection", "flex-direction")).toBe("row");
      expect.soft(cssValue(row, "r-flexWrap", "flex-wrap")).toBe("wrap");
      expect.soft(cssValue(row, "r-alignItems", "align-items")).toBe("flex-end");
      expect.soft(cssValue(row, "r-justifyContent", "justify-content")).toBeNull();
    });

    it("reads the panel sentence whole, as one element", async () => {
      const row = await selectFirst();
      expect.soft(row.getAttribute("aria-label")).toBe("がっこうでべんきょうしました。");
      const props = (el: Element) => {
        let f = fiberFrom(el);
        while (f && f.memoizedProps?.importantForAccessibility === undefined && f.memoizedProps?.testID !== "panel-sentence") {
          f = f.return;
        }
        return f?.memoizedProps ?? {};
      };
      for (const child of Array.from(row.children)) {
        expect.soft(props(child).importantForAccessibility, child.textContent ?? "").toBe("no-hide-descendants");
        expect.soft(props(child).accessibilityElementsHidden, child.textContent ?? "").toBe(true);
      }
    });
  });

  it("renders the Reading Panel above the story, not below it", async () => {
    const { client } = fakeApi();
    await openStory(client);

    const panel = await screen.findByLabelText("Reading Panel");
    const storyText = screen.getByLabelText("Story text");
    // The story must come after the panel in document order: the panel is the
    // fixed area on top and the story scrolls under it.
    expect(panel.compareDocumentPosition(storyText) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText("Tap a word to look it up. Tap punctuation to select its sentence.")).toBeTruthy();
  });

  it("the panel is one fixed-size container in both modes, and its content scrolls", async () => {
    const { client } = fakeApi();
    await openStory(client);

    // Both edges are the saved Story text size, written straight into the
    // style prop — the same value on web and Android, with no post-paint DOM
    // write to keep them in step.
    const box = () => {
      const el = screen.getByTestId("reading-panel");
      return { height: el.style.height, width: el.style.width };
    };
    const sentenceMode = box();
    expect(sentenceMode.height).toBe("147px"); // 7 x the default M size (21px)
    // The panel is as wide as the column of story text it sits above.
    expect(sentenceMode.width).toBe(screen.getByTestId("story-column").style.width);

    tap(0, 0);
    expect(box()).toEqual(sentenceMode); // word-mode: the same box

    // Nothing inside is clipped without a way to reach it: whatever the mode,
    // the panel's content sits in a scroll container.
    expect(cssValue(screen.getByTestId("panel-scroll"), "r-overflowY", "overflow-y")).toBe("auto");
  });

  it("marks tokens the new way: highlighter backgrounds, a dotted underline element, furigana", async () => {
    const { client } = fakeApi();
    await openStory(client);
    await screen.findByTestId("story-column");

    // Known words carry no mark at all.
    expect(hasClass("token-0-0", "bg-grammar")).toBe(false);
    expect(hasClass("token-0-0", "bg-grammar-focus")).toBe(false);
    expect(hasClass("token-0-0", "border-lookup-mark")).toBe(false);

    // An entry that is not Known: the 1px dotted underline element. It is an
    // element of its own below the word, with a real bottom border — a View
    // border paints on Android, where a text decoration on nested Text does not.
    expect(hasClass("token-1-0", "border-lookup-mark")).toBe(true);
    const column = screen.getByTestId("token-1-0");
    // The underline is an element of its own, below the word: an empty box, so
    // the mark never travels as a text decoration (which Android drops). Its
    // 1px dotted border comes from the style prop (RNW paints it as a rule),
    // and its colour class rides the element's props for both platforms.
    const underline = column.lastElementChild as HTMLElement;
    expect(underline.textContent).toBe("");
    expect(cssValue(underline, "r-borderBottomWidth", "border-bottom-width")).toBe("1px");
    const dotted =
      cssValue(underline, "r-borderStyle", "border-bottom-style") || cssValue(underline, "r-borderStyle", "border-style");
    expect(dotted).toBe("dotted");
    expect(fiberClassTokens(underline).includes("border-lookup-mark")).toBe(true);

    // Grammar Spans: the rounded highlighter background, stronger for Focus Set
    // spans — the radius belongs to the mark, so it can never be square.
    expect(hasClass("token-1-1", "bg-grammar")).toBe(true);
    expect(hasClass("token-1-1", "rounded-sm")).toBe(true);
    expect(hasClass("token-0-3", "bg-grammar-focus")).toBe(true);
    expect(hasClass("token-0-3", "rounded-sm")).toBe(true);

    // Furigana rides above the word in its own colour.
    expect(screen.getByTestId("furigana-1-2")).toBeTruthy();
    expect(hasClass("furigana-1-2", "text-furigana")).toBe(true);

    // The selected sentence gets its own background.
    tap(0, 0);
    await waitFor(() => expect(hasClass("token-0-0", "bg-selected-sentence")).toBe(true));
    expect(hasClass("token-1-0", "bg-selected-sentence")).toBe(false);
  });

  it("hides the Sentence Translation until the Learner reveals it", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tapPunctuation(0);
    const translation = await screen.findByLabelText("Sentence Translation");
    // Android has no CSS filter: a hidden translation is transparent, not blurred.
    expect(translation.getAttribute("style")).toContain("opacity: 0");

    fireEvent.click(translation);
    await waitFor(() =>
      expect((screen.getByLabelText("Sentence Translation") as HTMLElement).getAttribute("style")).not.toContain("opacity: 0"),
    );
  });
});
describe("hardware Back in the reader (mobile)", () => {
  it("closes the sheet, then the window, then the story, without unpinning", async () => {
    const { client } = fakeApi();
    await openStory(client);

    tap(0, 0);
    await pressPin("Save");
    await waitFor(() => expect(screen.getByRole("button", { name: "Change list" })).toBeTruthy());
    await flushPressConfig();
    fireEvent.click(screen.getByRole("button", { name: "Change list" }));
    await screen.findByTestId("save-list-l2");
    back.press();
    await waitFor(() => expect(screen.queryByTestId("save-list-l2")).toBeNull());

    await pressPin("Dictionary");
    await screen.findByTestId("dictionary-window");
    back.press();
    await waitFor(() => expect(screen.queryByTestId("dictionary-window")).toBeNull());
    expect(pinned(0)).toEqual([0]);

    // Still pinned, nothing open: Back leaves the reader for whatever screen
    // opened it. Since #48 that destination is the route's business; this suite
    // only proves the reader hands control back.
    back.press();
    await waitFor(() => expect(screen.queryByTestId("back-to-stories")).toBeNull());
    expect(await screen.findByTestId("stories-host")).toBeTruthy();
  });

  it("Next and Previous story clear the pin and the selection", async () => {
    const { client } = fakeApi();
    await openStory(client);

    for (const name of ["Next story", "Previous story"]) {
      tap(0, 0);
      expect(pinned(0)).toEqual([0]);
      await flushPressConfig();
      fireEvent.click(screen.getByRole("button", { name }));
      expect(pinned(0)).toEqual([]);
      expect(selectedSentences()).toEqual([]);
      expect(screen.queryByTestId("panel-lookup")).toBeNull();
    }
  });

  it("the header Back leaves the reader for the host", async () => {
    const { client } = fakeApi();
    await openStory(client);

    fireEvent.click(screen.getByTestId("back-to-stories"));
    await waitFor(() => expect(screen.queryByTestId("back-to-stories")).toBeNull());
    expect(await screen.findByTestId("stories-host")).toBeTruthy();
  });
});

/**
 * The className tokens an element's OWN Text handed to Uniwind, stopping at the
 * first fiber `boundary` accepts. Native Text colour does not inherit from a
 * parent View, so an ancestor's colour class must never satisfy a Text that has
 * none — fiberClassTokens, which walks every ancestor, would let it.
 */
function ownClassTokens(el: Element, boundary: (props: Record<string, unknown>) => boolean): string[] {
  const out: string[] = [];
  let f = fiberFrom(el);
  while (f && !(f.memoizedProps && boundary(f.memoizedProps))) {
    const cn = f.memoizedProps?.className;
    if (typeof cn === "string") out.push(...cn.split(/\s+/));
    f = f.return;
  }
  return out;
}

const isTokenColumn = (p: Record<string, unknown>) => typeof p.testID === "string" && p.testID.startsWith("token-");

describe("Reader text colour on the dark palette (Android paints a class-less Text black)", () => {
  it("gives every story word a colour of its own, marked or not", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const columns = Array.from(screen.getByTestId("story-column").querySelectorAll('[data-testid^="token-"]'));
    expect(columns.length).toBeGreaterThan(0);

    const missing: string[] = [];
    for (const column of columns) {
      // The word is the column's first non-empty child that is not the furigana line.
      const word = Array.from(column.children).find(
        (c) => (c.textContent ?? "") !== "" && !(c.getAttribute("data-testid") ?? "").startsWith("furigana-"),
      );
      if (!word) throw new Error(`no word text in ${column.getAttribute("data-testid")}`);
      if (!ownClassTokens(word, isTokenColumn).includes("text-foreground")) {
        missing.push(`${column.getAttribute("data-testid")} "${word.textContent}"`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("gives the punctuation the tokeniser left out the same colour", () => {
    const sentence: StorySentence = {
      ja: "はい。",
      en: "Yes.",
      tokens: [{ surface: "はい", start: 0, end: 2, reading: "はい", tag: "known", showFurigana: false }],
      grammarSpans: [],
      phrases: [],
    };
    render(
      <StoryTextSizeProvider>
        <StoryParagraph
          sentence={sentence}
          sentenceIndex={0}
          selected={false}
          pinFirst={-1}
          pinLast={-1}
          handlers={() => ({ onPress: () => {}, ref: () => {} })}
          onSelect={() => {}}
          fontSizePx={21}
          lineHeightPx={44}
        />
      </StoryTextSizeProvider>,
    );
    const gap = screen.getByText("。");
    const isParagraph = (p: Record<string, unknown>) =>
      typeof p.accessibilityLabel === "string" && p.accessibilityLabel.startsWith("Sentence ");
    expect(ownClassTokens(gap, isParagraph)).toContain("text-foreground");
  });

  it("hides the English title with opacity, not a transparent colour Android ignores", async () => {
    const { client } = fakeApi();
    await openStory(client);
    const row = screen.getByTestId("reader-title-translation");
    const english = () => within(row).getByText("A Day at School");
    const isRow = (p: Record<string, unknown>) => p.testID === "reader-title-translation";

    // Hidden: invisible by opacity. A `color: transparent` inline style is what
    // painted it black on a dark screen — it outranks the colour class, and Android
    // falls back to the default text colour instead of painting nothing.
    expect(english().getAttribute("style") ?? "").toContain("opacity: 0");
    expect(english().getAttribute("style") ?? "").not.toContain("transparent");

    // Revealed: shown in its own token colour, with no inline paint override.
    fireEvent.click(row);
    await waitFor(() => expect(english().getAttribute("style") ?? "").not.toContain("opacity: 0"));
    expect(english().getAttribute("style") ?? "").not.toContain("transparent");
    expect(ownClassTokens(english(), isRow)).toContain("text-muted-foreground");
  });
});

// Read Aloud (issue #143): the bar, the Reading Panel's replay, and what they
// ask the server for. The device's audio is a stand-in that records which clip
// it was given (each fake clip's bytes are its own name).
class FakePlayer implements ReadAloudPlayer {
  static all: FakePlayer[] = [];
  static played: string[] = [];
  loaded = "";
  rate = 1;
  playing = false;
  disposed = false;
  private ended: (() => void) | null = null;
  constructor() {
    FakePlayer.all.push(this);
  }
  async load(audio: ArrayBuffer) {
    this.loaded = new TextDecoder().decode(audio);
  }
  play() {
    this.playing = true;
    FakePlayer.played.push(this.loaded);
  }
  pause() {
    this.playing = false;
  }
  setRate(rate: number) {
    this.rate = rate;
  }
  onEnded(callback: () => void) {
    this.ended = callback;
  }
  dispose() {
    this.disposed = true;
    this.playing = false;
  }
  /** The clip plays to its end. */
  end() {
    this.playing = false;
    this.ended?.();
  }
}

describe("Story reader: Read Aloud (mobile)", () => {
  beforeEach(() => {
    FakePlayer.all = [];
    FakePlayer.played = [];
    readerExtras = { createPlayer: () => new FakePlayer() };
    secure.clear();
  });

  const player = () => FakePlayer.all.at(-1) as FakePlayer;
  const played = () => FakePlayer.played;
  const bar = () => screen.findByTestId("read-aloud-bar");
  /** The Reading Panel's own replay button (the bar has a Repeat button with the same label). */
  const panelReplay = () => {
    const panel = screen.queryByTestId("reading-panel");
    return panel ? within(panel).queryByRole("button", { name: "Replay this sentence" }) : null;
  };
  const tapSentence = (sentence: number) => tapPunctuation(sentence);
  const panelText = () => screen.getByTestId("panel-scroll").textContent ?? "";
  const open = async (opts: Parameters<typeof fakeApi>[0] = {}, language: InterfaceLanguage = "en") => {
    const api = fakeApi(opts);
    await openStory(api.client, language);
    return api;
  };

  it("shows nothing when no speech provider is assigned", async () => {
    await open();
    tapSentence(0);
    await screen.findByRole("button", { name: "Sentence Translation" });
    expect(screen.queryByTestId("read-aloud-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Replay this sentence" })).toBeNull();
  });

  it("draws the bar with its labelled controls once a speech provider is assigned", async () => {
    await open({ speech: true });
    const region = within(await bar());
    expect(region.getByRole("button", { name: "Previous sentence" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Next sentence" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Playback speed 1×" })).toBeTruthy();
    // The Story's own Previous/Next story buttons are a different pair.
    expect(screen.getByRole("button", { name: "Previous story" })).toBeTruthy();
  });

  it("replays the selected sentence from the Reading Panel, without touching the blur", async () => {
    const { requests } = await open({ speech: true });
    await bar();
    expect(panelReplay()).toBeNull();

    tapSentence(1);
    await waitFor(() => expect(panelReplay()).not.toBeNull());
    fireEvent.click(panelReplay() as HTMLElement);

    await waitFor(() => expect(played()).toEqual(["1"]));
    expect(requests.filter((r) => r.path === "/stories/st-1/sentences/1/audio")).toHaveLength(1);
    expect(requests.filter((r) => r.path === "/reading-settings" && r.method === "PUT")).toHaveLength(0);
    expect(screen.getByTestId("translation-hidden-note")).toBeTruthy();
  });

  describe("with a Voice Clip in the Dictionary Entry (issue 151)", () => {
    const WITH_CLIP: MinedSentence = { ...MINED_MISE, hasVoiceClip: true };
    let voicePlayers: FakePlayer[];

    beforeEach(() => {
      voicePlayers = [];
      voiceClipHook.make = () => {
        const made = new FakePlayer();
        FakePlayer.all.pop(); // Read Aloud's player is the one `player()` means
        voicePlayers.push(made);
        return made;
      };
    });
    afterEach(() => {
      voiceClipHook.make = null;
    });

    async function openDictionary() {
      tap(1, 0); // みせ
      await pressPin("Dictionary");
      const win = await screen.findByTestId("dictionary-window");
      return within(await within(win).findByTestId("mined-sentences"));
    }

    it("pauses Read Aloud when a Voice Clip is played", async () => {
      await open({ speech: true, mined: [WITH_CLIP] });
      await bar();
      const mined = await openDictionary();
      fireEvent.click(screen.getByTestId("read-aloud-bar").querySelector('[aria-label="Play"]') as HTMLElement);
      await waitFor(() => expect(player().playing).toBe(true));

      fireEvent.click(mined.getByRole("button", { name: "Play the Voice Clip" }));
      await waitFor(() => expect(voicePlayers[0]?.playing).toBe(true));
      expect(player().playing).toBe(false);
    });

    it("stops the Voice Clip when Read Aloud starts", async () => {
      await open({ speech: true, mined: [WITH_CLIP] });
      await bar();
      const mined = await openDictionary();
      fireEvent.click(mined.getByRole("button", { name: "Play the Voice Clip" }));
      await waitFor(() => expect(voicePlayers[0]?.playing).toBe(true));

      // The window hides the bar from assistive tech, so find its Play button by its label.
      fireEvent.click(screen.getByTestId("read-aloud-bar").querySelector('[aria-label="Play"]') as HTMLElement);
      await waitFor(() => expect(player().playing).toBe(true));
      expect(voicePlayers[0]?.playing).toBe(false);
      expect(mined.getByRole("button", { name: "Play the Voice Clip" })).toBeTruthy();
    });
  });

  it("has a Repeat button between previous and play, disabled until something plays", async () => {
    await open({ speech: true });
    const region = within(await bar());
    const names = region.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names.slice(0, 4)).toEqual(["Previous sentence", "Replay this sentence", "Play", "Next sentence"]);
    expect(region.getByRole("button", { name: "Replay this sentence" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("Repeat restarts the playing clip and the Story carries on", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    await waitFor(() =>
      expect(region.getByRole("button", { name: "Replay this sentence" }).getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(region.getByRole("button", { name: "Replay this sentence" }));
    await waitFor(() => expect(played()).toEqual(["title", "title"]));

    act(() => player().end());
    await waitFor(() => expect(played()).toEqual(["title", "title", "0"]));
  });

  it("disables Repeat when a clip fails and the bar shows the error", async () => {
    await open({
      speech: true,
      clip: { title: () => json(502, { code: "speech_rate_limited", message: "The speech provider is busy" }) },
    });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    const alert = await region.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(region.getByRole("button", { name: "Replay this sentence" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("reads the whole Story from the title, selecting each sentence as it goes", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));

    await waitFor(() => expect(played()).toEqual(["title"]));
    expect(region.getByRole("button", { name: "Pause" })).toBeTruthy();

    act(() => player().end());
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
    // The Reading Panel follows the playing sentence.
    await waitFor(() => expect(panelText()).toContain("I studied at school."));

    act(() => player().end());
    await waitFor(() => expect(played()).toEqual(["title", "0", "1"]));
    await waitFor(() => expect(panelText()).toContain("I went to the shop."));

    act(() => player().end());
    await waitFor(() => expect(region.getByRole("button", { name: "Play" })).toBeTruthy());
  });

  it("starts from the title whatever is selected, and jumps to one the Learner taps while it plays", async () => {
    await open({ speech: true });
    const region = within(await bar());
    tapSentence(1);
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    tapSentence(0);
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
  });

  it("tapping a punctuation token while it plays jumps there and keeps playing", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    fireEvent.click(token(1, 3));
    await waitFor(() => expect(played()).toEqual(["title", "1"]));
    expect(player().playing).toBe(true);
    expect(pinned(1)).toEqual([]);
  });

  it("tapping a word of the sentence just heard, in the gap after it, resumes from that sentence", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    act(() => player().end());
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
    await waitFor(() => expect(region.getByRole("button", { name: "Pause" })).toBeTruthy());

    act(() => player().end());
    tap(0, 0);
    await wait(400);
    expect(played()).toEqual(["title", "0"]);
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title", "0", "0"]));
  });

  it("tapping a word pauses, and play resumes from that word's sentence", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    tap(1, 0);
    expect(player().playing).toBe(false);
    expect(pinned(1)).toEqual([0]);
    await flushPressConfig();
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title", "1"]));

    // ‹ into the sentence before does the same.
    await pressPin("Previous word");
    expect(player().playing).toBe(false);
    await flushPressConfig();
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title", "1", "0"]));
  });

  it("moves the highlight with playback and drops a pin left behind", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    act(() => player().end());
    await waitFor(() => expect(selectedSentences()).toEqual([0]));

    tap(0, 0);
    await flushPressConfig();
    fireEvent.click(region.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(selectedSentences()).toEqual([1]));
    expect(pinned(0)).toEqual([]);
    expect(screen.queryByTestId("panel-lookup")).toBeNull();
  });

  it("stops a one-sentence replay when a word of another sentence is tapped", async () => {
    await open({ speech: true });
    await bar();
    tapSentence(1);
    await waitFor(() => expect(panelReplay()).not.toBeNull());
    fireEvent.click(panelReplay() as HTMLElement);
    await waitFor(() => expect(player().playing).toBe(true));

    tap(0, 0);
    expect(player().playing).toBe(false);
    // Stopped, not paused: Play starts the Story from the top.
    await flushPressConfig();
    fireEvent.click(within(await bar()).getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["1", "title"]));
  });

  it("pauses and resumes, and steps by sentence", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    fireEvent.click(region.getByRole("button", { name: "Pause" }));
    expect(player().playing).toBe(false);
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(player().playing).toBe(true));
    expect(player().loaded).toBe("title"); // the same clip carried on

    fireEvent.click(region.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(played()).toContain("0"));
    fireEvent.click(region.getByRole("button", { name: "Next sentence" }));
    await waitFor(() => expect(played()).toContain("1"));
    await waitFor(() => expect(panelText()).toContain("I went to the shop."));

    fireEvent.click(region.getByRole("button", { name: "Previous sentence" }));
    await waitFor(() => expect(played().at(-1)).toBe("0"));
  });

  it("cycles the speed, applies it, and remembers it on this device", async () => {
    await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Playback speed 1×" }));
    expect(region.getByRole("button", { name: "Playback speed 1.25×" })).toBeTruthy();
    await waitFor(() => expect(secure.get("vjt.readAloudSpeed")).toBe("1.25"));

    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    expect(player().rate).toBe(1.25);

    fireEvent.click(region.getByRole("button", { name: "Playback speed 1.25×" }));
    expect(region.getByRole("button", { name: "Playback speed 0.75×" })).toBeTruthy();
    expect(player().rate).toBe(0.75);
  });

  it("starts at the saved speed", async () => {
    secure.set("vjt.readAloudSpeed", "0.75");
    await open({ speech: true });
    expect(await within(await bar()).findByRole("button", { name: "Playback speed 0.75×" })).toBeTruthy();
  });

  it("stops the Story on a failed clip, shows the error in the bar, and Retry plays it again", async () => {
    let failures = 1;
    await open({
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
    await open({
      speech: true,
      clip: { title: () => json(409, { code: "speech_not_assigned", message: "No speech provider" }) },
    });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.queryByTestId("read-aloud-bar")).toBeNull());
    expect(screen.queryByRole("button", { name: "Replay this sentence" })).toBeNull();
  });

  it("stops playing when the app goes to the background", async () => {
    let onChange: ((state: string) => void) | null = null;
    const spy = vi.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (s: string) => void) => {
      onChange = listener;
      return { remove: () => undefined };
    }) as unknown as typeof AppState.addEventListener);
    try {
      await open({ speech: true });
      const region = within(await bar());
      fireEvent.click(region.getByRole("button", { name: "Play" }));
      await waitFor(() => expect(played()).toEqual(["title"]));

      act(() => onChange?.("background"));
      expect(player().playing).toBe(false);
      expect(region.getByRole("button", { name: "Play" })).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it("stops playing when the reader's screen loses focus", async () => {
    const api = fakeApi({ speech: true });
    const ui = () => (
      <InterfaceLanguageProvider language="en" setLanguage={() => undefined}>
        <StoryTextSizeProvider>
          <PortalHost />
          <SizeProbe />
          <ReaderHarness client={api.client} />
        </StoryTextSizeProvider>
      </InterfaceLanguageProvider>
    );
    const { rerender } = render(ui());
    await screen.findByTestId("back-to-stories");
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));

    readerExtras = { ...readerExtras, active: false };
    rerender(ui());
    await waitFor(() => expect(player().playing).toBe(false));
    expect(region.getByRole("button", { name: "Play" })).toBeTruthy();
  });

  it("releases the player when the reader goes away", async () => {
    const api = fakeApi({ speech: true });
    const { unmount } = renderReader(api.client);
    await screen.findByTestId("back-to-stories");
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    const element = player();
    unmount();
    expect(element.playing).toBe(false);
    expect(element.disposed).toBe(true);
  });

  it("listening is not a Weak Signal", async () => {
    const { requests } = await open({ speech: true });
    const region = within(await bar());
    fireEvent.click(region.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(played()).toEqual(["title"]));
    act(() => player().end());
    await waitFor(() => expect(played()).toEqual(["title", "0"]));
    expect(weakSignals(requests)).toHaveLength(0);
  });

  it("speaks its controls in Japanese", async () => {
    await open({ speech: true }, "ja");
    const region = within(await bar());
    expect(region.getByRole("button", { name: "再生" })).toBeTruthy();
    expect(region.getByRole("button", { name: "前の文" })).toBeTruthy();
  });
});
