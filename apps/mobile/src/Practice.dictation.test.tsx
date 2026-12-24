import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AppState } from "react-native";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider, type ReadAloudPlayer } from "@vjt/core";

import { flushPressConfig } from "../test/press-config.ts";
import { unrubyfiedKanji } from "./test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const WORDS = ["学校", "公園", "病院"];

function freshRun(): PracticeSession {
  return {
    id: "practice-1",
    state: "in_progress",
    targetSize: WORDS.length,
    skipped: 0,
    exercises: WORDS.map((_, i): PracticeExercise => ({
      id: `e${i + 1}`,
      kind: "dictation",
      itemKind: "vocabulary",
      itemRef: "",
      prompt: `${i + 1}番は＿＿＿です。`,
      instruction: "Type the missing word.",
      storyId: "s-1",
      sentenceIndex: i,
      attempts: 0,
      answered: false,
    })),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("mobile Practice: Listening Dictation", () => {
  let session: PracticeSession;
  let posts: unknown[];
  let clips: string[];
  let heard: string[];
  let speech: boolean;
  let fetchMock: ReturnType<typeof vi.fn>;
  let player: ReadAloudPlayer & { disposed: boolean; pauses: number };

  beforeEach(() => {
    session = freshRun();
    posts = [];
    clips = [];
    heard = [];
    speech = true;
    let loaded = "";
    let rate = 1;
    player = {
      disposed: false,
      pauses: 0,
      load: async (audio) => {
        loaded = new TextDecoder().decode(audio);
      },
      play: async () => {
        heard.push(`${loaded}@${rate}`);
      },
      pause() {
        player.pauses += 1;
      },
      setRate: (next) => {
        rate = next;
      },
      onEnded: () => undefined,
      dispose() {
        player.disposed = true;
      },
    };
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const clip = /stories\/s-1\/sentences\/(\d+)\/audio/.exec(request.url);
      if (clip) {
        clips.push(clip[1]!);
        return new Response(new TextEncoder().encode(clip[1]));
      }
      if (request.method === "GET") return json(session);
      const body = (await request.json()) as { exerciseId?: string; text?: string; skip?: boolean };
      posts.push(body);
      if (body.exerciseId === undefined) {
        if (!speech) return json({ code: "speech_not_assigned", message: "No AI provider is assigned to speech." }, 409);
        session = freshRun();
        return json(session);
      }
      const at = session.exercises.findIndex((e) => e.id === body.exerciseId);
      const correct = body.text === WORDS[at];
      Object.assign(session.exercises[at]!, {
        answered: true,
        correct,
        answerText: WORDS[at],
        translation: `Sentence ${at + 1}.`,
        ...(body.skip ? { skipped: true } : { givenText: body.text, verdict: correct ? "correct" : "unrecognised" }),
      });
      if (session.exercises.every((e) => e.answered)) {
        const scored = session.exercises.filter((e) => !e.skipped);
        session.state = "complete";
        session.results = { total: scored.length, correct: scored.filter((e) => e.correct).length };
      }
      return json({ correct, state: session.state });
    });
  });

  function renderPractice(language: "en" | "ja-furigana" = "en", active = true) {
    const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
    const screenFor = (focused: boolean) => (
      <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
        <Practice client={client} createPlayer={() => player} active={focused} />
      </InterfaceLanguageProvider>
    );
    const view = render(screenFor(active));
    return { ...view, blur: () => view.rerender(screenFor(false)) };
  }

  const button = (name: string) => screen.getByRole("button", { name });
  const box = () => screen.getByRole<HTMLInputElement>("textbox");
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const press = async (name: string) => {
    await flushPressConfig();
    fireEvent.click(button(name));
  };
  const settled = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));
  const type = (text: string) => fireEvent.change(box(), { target: { value: text } });

  it("plays, replays, answers and skips", async () => {
    renderPractice();
    await press("Listening Dictation");
    await waitFor(() => expect(heard).toEqual(["0@1"]));
    expect(posts[0]).toEqual({ mode: "listening_dictation" });
    expect([...clips].sort()).toEqual(["0", "1"]);
    expect(screen.queryByText("Sentence 1.")).toBeNull();

    await press("Slower");
    await waitFor(() => expect(heard.at(-1)).toBe("0@0.75"));
    await press("Play again");
    await waitFor(() => expect(heard.at(-1)).toBe("0@1"));

    type("学校");
    await press("Submit");
    await settled();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("1番は学校です。");
    expect(verdict()).toContain("Sentence 1.");
    await press("Continue");

    await waitFor(() => expect(heard.at(-1)).toBe("1@1"));
    expect([...clips].sort()).toEqual(["0", "1", "2"]);
    await press("Skip");
    await settled();
    expect(verdict()).toContain("Skipped, not counted");
    expect(verdict()).toContain("2番は公園です。");
    expect(posts.at(-1)).toEqual({ exerciseId: "e2", skip: true });
    await press("Continue");

    await waitFor(() => expect(heard.at(-1)).toBe("2@1"));
    type("えき");
    await press("Submit");
    await settled();
    await press("Continue");

    await waitFor(() => expect(screen.getByText("Listening Dictation complete")).toBeTruthy());
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("病院 — 3番は病院です。")).toBeTruthy();
    expect(screen.queryByText("公園 — 2番は公園です。")).toBeNull();
    expect(player.disposed).toBe(true);
  });

  it("ends sensibly when every sentence was skipped", async () => {
    renderPractice();
    await press("Listening Dictation");
    for (let i = 0; i < WORDS.length; i += 1) {
      await screen.findByText(`Exercise ${i + 1} of 3`);
      await press("Skip");
      await settled();
      await press("Continue");
    }
    await waitFor(() => expect(screen.getByText("You skipped every sentence, so there is no score.")).toBeTruthy());
    expect(screen.queryByText("0 of 0 correct")).toBeNull();
  });

  it("stops when the screen or the app goes away, and releases on leaving", async () => {
    const listeners: ((state: string) => void)[] = [];
    const spy = vi.spyOn(AppState, "addEventListener").mockImplementation(((_: string, run: (state: string) => void) => {
      listeners.push(run);
      return { remove: () => undefined };
    }) as typeof AppState.addEventListener);
    const view = renderPractice();
    await press("Listening Dictation");
    await waitFor(() => expect(heard).toHaveLength(1));
    let before = player.pauses;
    act(() => listeners.forEach((run) => run("background")));
    expect(player.pauses).toBeGreaterThan(before);
    before = player.pauses;
    view.blur();
    expect(player.pauses).toBeGreaterThan(before);
    view.unmount();
    expect(player.disposed).toBe(true);
    spy.mockRestore();
  });

  it("does not autoplay when the card appears while the app is in the background", async () => {
    const was = AppState.currentState;
    Object.defineProperty(AppState, "currentState", { configurable: true, value: "background" });
    renderPractice();
    await press("Listening Dictation");
    await screen.findByText("Exercise 1 of 3");
    await waitFor(() => expect(screen.queryByText("Loading the audio…")).toBeNull());
    await act(async () => new Promise((done) => setTimeout(done, 20)));
    expect(heard).toEqual([]);
    Object.defineProperty(AppState, "currentState", { configurable: true, value: was });
  });

  it("does not start without a speech provider, and says what to do", async () => {
    speech = false;
    renderPractice();
    await press("Listening Dictation");
    await screen.findByText("No AI provider is assigned to speech.");
    expect(clips).toEqual([]);
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    renderPractice("ja-furigana");
    await press("聞き取り");
    await waitFor(() => expect(heard).toHaveLength(1));
    const chrome = () => unrubyfiedKanji(document.body, ["practice-prompt", "scene-japanese"]);
    expect(chrome()).toEqual([]);
    await press("スキップ");
    await waitFor(() => expect(verdict()).toContain("Sentence 1."));
    expect(chrome()).toEqual([]);
  });
});
