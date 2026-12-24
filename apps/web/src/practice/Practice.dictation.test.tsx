import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider, type ReadAloudPlayer } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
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

describe("Practice (web): Listening Dictation", () => {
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

  function renderPractice(language: "en" | "ja-furigana" = "en") {
    const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
    return render(
      <MemoryRouter>
        <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
          <Practice client={client} createPlayer={() => player} />
        </InterfaceLanguageProvider>
      </MemoryRouter>,
    );
  }

  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const box = () => screen.getByRole<HTMLInputElement>("textbox");
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const continueFocused = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

  it("plays, replays, answers and skips from the keyboard", async () => {
    const user = userEvent.setup();
    renderPractice();
    fireEvent.click(button("Listening Dictation"));
    await waitFor(() => expect(heard).toEqual(["0@1"]));
    expect(posts[0]).toEqual({ mode: "listening_dictation" });
    expect([...clips].sort()).toEqual(["0", "1"]);
    expect(document.activeElement).toBe(box());
    expect(screen.queryByText("Sentence 1.")).toBeNull();

    await user.keyboard("{Alt>}s{/Alt}");
    await waitFor(() => expect(heard.at(-1)).toBe("0@0.75"));
    await user.click(button("Play again"));
    await waitFor(() => expect(heard.at(-1)).toBe("0@1"));
    expect(document.activeElement).toBe(box());
    await user.keyboard("{Alt>}r{/Alt}");
    await waitFor(() => expect(heard).toHaveLength(4));
    expect(box().value).toBe("");

    await user.keyboard("学校{Enter}");
    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("1番は学校です。");
    expect(verdict()).toContain("Sentence 1.");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(heard.at(-1)).toBe("1@1"));
    expect([...clips].sort()).toEqual(["0", "1", "2"]);
    await user.click(button("Skip"));
    await continueFocused();
    expect(verdict()).toContain("Skipped, not counted");
    expect(verdict()).toContain("1番は公園です。".replace("1番", "2番"));
    expect(posts.at(-1)).toEqual({ exerciseId: "e2", skip: true });
    await user.keyboard("{Enter}");

    await waitFor(() => expect(heard.at(-1)).toBe("2@1"));
    await user.keyboard("えき{Enter}");
    await continueFocused();
    await user.keyboard("{Enter}");

    await screen.findByRole("heading", { name: "Listening Dictation complete" });
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("病院 — 3番は病院です。")).toBeTruthy();
    expect(screen.queryByText("公園 — 2番は公園です。")).toBeNull();
    expect(player.disposed).toBe(true);
  });

  it("ends sensibly when every sentence was skipped", async () => {
    const user = userEvent.setup();
    renderPractice();
    fireEvent.click(button("Listening Dictation"));
    for (let i = 0; i < WORDS.length; i += 1) {
      await screen.findByText(`Exercise ${i + 1} of 3`);
      await user.click(button("Skip"));
      await continueFocused();
      await user.keyboard("{Enter}");
    }
    await screen.findByRole("heading", { name: "Listening Dictation complete" });
    expect(screen.getByText("You skipped every sentence, so there is no score.")).toBeTruthy();
    expect(screen.queryByText("0 of 0 correct")).toBeNull();
  });

  it("stops and releases the audio when the Learner leaves", async () => {
    const view = renderPractice();
    fireEvent.click(button("Listening Dictation"));
    await waitFor(() => expect(heard).toHaveLength(1));
    view.unmount();
    expect(player.disposed).toBe(true);
  });

  it("does not autoplay when the card appears on a hidden page", async () => {
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    renderPractice();
    fireEvent.click(button("Listening Dictation"));
    await waitFor(() => expect(button("Play again")).toBeTruthy());
    await waitFor(() => expect(screen.queryByText("Loading the audio…")).toBeNull());
    await act(async () => new Promise((done) => setTimeout(done, 20)));
    expect(heard).toEqual([]);
    hidden.mockRestore();
  });

  it("does not start without a speech provider, and says what to do", async () => {
    speech = false;
    renderPractice();
    fireEvent.click(button("Listening Dictation"));
    await screen.findByText("No AI provider is assigned to speech.");
    expect(clips).toEqual([]);
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    const user = userEvent.setup();
    const { container } = renderPractice("ja-furigana");
    fireEvent.click(button("聞き取り"));
    await waitFor(() => expect(heard).toHaveLength(1));
    // The sentence and the word are learning content, not chrome.
    const chrome = () => unrubyfiedKanji(container).filter((text) => !/[＿。]/u.test(text));
    expect(chrome()).toEqual([]);
    await user.keyboard("{Alt>}r{/Alt}");
    fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    await waitFor(() => expect(verdict()).toContain("Sentence 1."));
    expect(chrome()).toEqual([]);
  });
});
