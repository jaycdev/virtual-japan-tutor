import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { flushPressConfig } from "../test/press-config.ts";
import { unrubyfiedKanji } from "./test/kanjiCoverage.ts";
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

describe("mobile Practice: Synonym Showdown", () => {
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
      <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
        <Practice client={client} />
      </InterfaceLanguageProvider>,
    );
  }

  const button = (name: string) => screen.getByRole("button", { name });
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const press = async (name: string) => {
    await flushPressConfig();
    fireEvent.click(button(name));
  };
  const settled = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

  it("plays a whole run", async () => {
    renderPractice();
    await press("Synonym Showdown");
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts[0]).toEqual({ mode: "synonym_showdown" });
    expect(screen.getByText("Pick the expression that fits.")).toBeTruthy();
    expect(screen.getByText("Rain stopped me going.")).toBeTruthy();
    expect(screen.queryByText("A bad result.")).toBeNull();

    await press("おかげで");
    await settled();
    expect(verdict()).toContain("Not quite. Correct answer: せいで");
    expect(verdict()).toContain("雨のせいで、行けなかった。");
    expect(verdict()).toContain("A bad result.");

    await press("Continue");
    await waitFor(() => expect(screen.getByText("Exercise 2 of 2")).toBeTruthy());
    await press("おかげで");
    await settled();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("君のおかげで、勝てた。");
    expect(verdict()).toContain("A good result.");

    await press("Continue");
    await waitFor(() => expect(screen.getByText("Synonym Showdown complete")).toBeTruthy());
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("Missed expressions")).toBeTruthy();
    expect(screen.getByText("せいで")).toBeTruthy();
    expect(screen.getByText("A bad result.")).toBeTruthy();

    await press("Go again");
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts.at(-1)).toEqual({ mode: "synonym_showdown" });
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    renderPractice("ja-furigana");
    expect(unrubyfiedKanji(document.body, ["practice-prompt"])).toEqual([]);
    await press("類義語対決");
    await screen.findByRole("button", { name: "せいで" });
    expect(unrubyfiedKanji(document.body, ["practice-prompt"])).toEqual([]);
    await press("くせに");
    await screen.findByText("A bad result.");
    expect(unrubyfiedKanji(document.body, ["practice-prompt"])).toEqual([]);
  });
});
