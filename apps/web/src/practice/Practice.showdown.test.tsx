import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const OPTIONS = ["せいで", "おかげで", "くせに"].map((text, i) => ({ id: "abc"[i]!, text }));
const SENTENCES = [
  { id: "e1", prompt: "雨の＿＿＿、行けなかった。", cue: "Rain stopped me going.", right: "a", reason: "A bad result." },
  { id: "e2", prompt: "君の＿＿＿、勝てた。", cue: "Thanks to you we won.", right: "b", reason: "A good result." },
];

function freshRun(): PracticeSession {
  return {
    id: "practice-1",
    state: "in_progress",
    targetSize: SENTENCES.length,
    skipped: 0,
    exercises: SENTENCES.map((s): PracticeExercise => ({
      id: s.id,
      kind: "confusable",
      itemKind: "grammar",
      itemRef: s.id,
      prompt: s.prompt,
      instruction: "Pick the expression that fits.",
      cue: s.cue,
      options: OPTIONS,
      answered: false,
    })),
  };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("Practice (web): Synonym Showdown", () => {
  let session: PracticeSession;
  let posts: unknown[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = freshRun();
    posts = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === "GET") return json(session);
      const body = (await request.json()) as { exerciseId?: string; optionId?: string };
      posts.push(body);
      if (body.exerciseId === undefined) {
        session = freshRun();
        return json(session);
      }
      const sentence = SENTENCES.find((s) => s.id === body.exerciseId)!;
      const ex = session.exercises.find((e) => e.id === body.exerciseId)!;
      const correct = body.optionId === sentence.right;
      Object.assign(ex, {
        answered: true,
        correct,
        chosenOptionId: body.optionId,
        correctOptionId: sentence.right,
        answerText: OPTIONS.find((o) => o.id === sentence.right)!.text,
        reason: sentence.reason,
      });
      if (session.exercises.every((e) => e.answered)) {
        session.state = "complete";
        session.results = { total: 2, correct: session.exercises.filter((e) => e.correct).length };
      }
      return json({ correct, correctOptionId: sentence.right, state: session.state });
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

  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const continueFocused = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

  it("plays a whole run with keys and the mouse", async () => {
    const user = userEvent.setup();
    renderPractice();
    fireEvent.click(button("Synonym Showdown"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts[0]).toEqual({ mode: "synonym_showdown" });
    expect(screen.getByText("Pick the expression that fits.")).toBeTruthy();
    expect(screen.getByText("Rain stopped me going.")).toBeTruthy();
    expect(screen.queryByText("A bad result.")).toBeNull();

    await waitFor(() => expect(document.activeElement).toBe(button("せいで")));
    await user.keyboard("2");
    await continueFocused();
    expect(verdict()).toContain("Not quite. Correct answer: せいで");
    expect(verdict()).toContain("雨のせいで、行けなかった。");
    expect(verdict()).toContain("A bad result.");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.getByText("Exercise 2 of 2")).toBeTruthy());
    fireEvent.click(button("おかげで"));
    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("君のおかげで、勝てた。");
    expect(verdict()).toContain("A good result.");
    await user.keyboard("{Enter}");

    await screen.findByRole("heading", { name: "Synonym Showdown complete" });
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Missed expressions" })).toBeTruthy();
    expect(screen.getByText("せいで")).toBeTruthy();
    expect(screen.getByText("A bad result.")).toBeTruthy();

    fireEvent.click(button("Go again"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts.at(-1)).toEqual({ mode: "synonym_showdown" });
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    const user = userEvent.setup();
    const { container } = renderPractice("ja-furigana");
    expect(unrubyfiedKanji(container)).toEqual([]);
    fireEvent.click(button("類義語対決"));
    await screen.findByRole("button", { name: "せいで" });
    expect(unrubyfiedKanji(container)).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(button("せいで")));
    await user.keyboard("3");
    await screen.findByText("A bad result.");
    expect(unrubyfiedKanji(container)).toEqual([]);
  });
});
