import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const WORDS = [
  { id: "e1", prompt: "学校", reading: "がっこう", meaning: "school" },
  { id: "e2", prompt: "校長", reading: "こうちょう", meaning: "principal" },
];
const OPTIONS = ["school", "principal", "cat", "dog"].map((text, i) => ({ id: "abcd"[i]!, text }));

function freshRun(): PracticeSession {
  return {
    id: "practice-1",
    state: "in_progress",
    targetSize: WORDS.length,
    skipped: 0,
    exercises: WORDS.map((w): PracticeExercise => ({
      id: w.id,
      kind: "kanji_word",
      itemKind: "vocabulary",
      itemRef: w.id,
      prompt: w.prompt,
      instruction: "Type the reading.",
      step: "reading",
      attempts: 0,
      answered: false,
    })),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Practice (web): Kanji Detective", () => {
  let session: PracticeSession;
  let posts: unknown[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = freshRun();
    posts = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === "GET") return json(session);
      const body = (await request.json()) as {
        exerciseId?: string;
        text?: string;
        giveUp?: boolean;
        optionId?: string;
      };
      posts.push(body);
      if (body.exerciseId === undefined) {
        session = freshRun();
        return json(session);
      }
      const word = WORDS.find((w) => w.id === body.exerciseId)!;
      const ex = session.exercises.find((e) => e.id === body.exerciseId)!;
      const right = OPTIONS.find((o) => o.text === word.meaning)!.id;
      const finish = (extra: Partial<PracticeExercise>) => {
        Object.assign(ex, { answered: true, answerText: word.reading, meaning: word.meaning, ...extra });
        if (session.exercises.every((e) => e.answered)) {
          session.state = "complete";
          session.results = { total: 2, correct: session.exercises.filter((e) => e.correct).length };
        }
      };
      if (body.optionId !== undefined) {
        const correct = ex.readingCorrect === true && body.optionId === right;
        finish({ correct, chosenOptionId: body.optionId, correctOptionId: right });
        return json({ correct, correctOptionId: right, state: session.state });
      }
      if (body.giveUp) {
        finish({ correct: false, readingCorrect: false });
        return json({ correct: false, verdict: "unrecognised", retry: false, state: session.state });
      }
      const correct = body.text === word.reading;
      const verdict = correct ? "correct" : "unrecognised";
      if (!correct && ex.attempts === 0) {
        ex.attempts = 1;
        return json({ correct, verdict, retry: true, step: "reading", state: session.state });
      }
      Object.assign(ex, {
        step: "meaning",
        instruction: "Pick the meaning.",
        options: OPTIONS,
        answerText: word.reading,
        readingCorrect: correct,
      });
      return json({ correct, verdict, retry: false, step: "meaning", state: session.state });
    });
  });

  function renderPractice(language: "en" | "ja-furigana" = "en") {
    const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
    return render(
      <MemoryRouter>
        <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
          <Practice client={client} />
        </InterfaceLanguageProvider>
      </MemoryRouter>,
    );
  }

  const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Your answer" });
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const continueFocused = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));
  const start = async () => {
    fireEvent.click(button("Kanji Detective"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
  };

  it("lists the Practice Modes under the usual session", () => {
    renderPractice();
    expect(screen.getByRole("heading", { name: "Practice Modes" })).toBeTruthy();
    expect(button("Speed-Run")).toBeTruthy();
    expect(button("Kanji Detective")).toBeTruthy();
    expect(screen.getByText(/made of kanji you know/)).toBeTruthy();
  });

  it("plays both steps from the keyboard and shows the results", async () => {
    const user = userEvent.setup();
    renderPractice();
    await start();
    expect(posts[0]).toEqual({ mode: "kanji_detective" });
    expect(screen.getByText("Type the reading.")).toBeTruthy();
    expect(screen.getByText("学校")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(input()));
    expect(screen.queryByText("school")).toBeNull();

    await user.keyboard("ねこ{Enter}");
    await waitFor(() => expect(verdict()).toBe("Check the form or spelling"));
    await user.clear(input());
    await user.keyboard("がっこう{Enter}");

    await waitFor(() => expect(screen.getByText("Pick the meaning.")).toBeTruthy());
    expect(screen.getByText("Reading correct: がっこう")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    const first = screen.getByRole("button", { name: "school" });
    await waitFor(() => expect(document.activeElement).toBe(first));
    await user.keyboard("1");

    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("Reading: がっこう");
    expect(verdict()).toContain("Meaning: school");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.getByText("Exercise 2 of 2")).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(input()));
    expect(input().value).toBe("");
    fireEvent.click(button("Show answer"));
    await continueFocused();
    expect(posts.at(-1)).toEqual({ exerciseId: "e2", giveUp: true });
    expect(verdict()).toContain("Not quite");
    expect(verdict()).toContain("Reading: こうちょう");
    expect(verdict()).toContain("Meaning: principal");
    expect(screen.queryByRole("button", { name: "school" })).toBeNull();
    await user.keyboard("{Enter}");

    const heading = await screen.findByRole("heading", { name: "Kanji Detective complete" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("Longest streak: 1")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Missed words" })).toBeTruthy();
    expect(screen.getByText("校長（こうちょう）")).toBeTruthy();
    expect(screen.getByText("principal")).toBeTruthy();
    expect(screen.queryByText("学校（がっこう）")).toBeNull();

    fireEvent.click(button("Go again"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts.at(-1)).toEqual({ mode: "kanji_detective" });
  });

  it("states a wrong reading above the word and still asks for the meaning", async () => {
    const user = userEvent.setup();
    renderPractice();
    await start();
    await user.keyboard("あ{Enter}");
    await waitFor(() => expect(verdict()).toBe("Check the form or spelling"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByText("Not quite. Correct reading: がっこう")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "school" }));
    await continueFocused();
    expect(verdict()).toContain("Not quite");
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    const { container } = renderPractice("ja-furigana");
    expect(unrubyfiedKanji(container)).toEqual([]);
    fireEvent.click(button("漢字探偵"));
    const box = await screen.findByRole("textbox");
    expect(unrubyfiedKanji(container)).toEqual([]);
    fireEvent.change(box, { target: { value: "がっこう" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByRole("button", { name: "school" });
    expect(unrubyfiedKanji(container)).toEqual([]);
  });
});
