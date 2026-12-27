import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const sentence: PracticeExercise = {
  id: "e1",
  kind: "confusable",
  itemKind: "grammar",
  itemRef: "",
  prompt: "会議の＿＿＿、彼はずっと黙っていた。",
  instruction: "Pick the expression that fits.",
  cue: "He stayed silent for the whole meeting.",
  options: [
    { id: "a", text: "間" },
    { id: "b", text: "間に" },
    { id: "c", text: "うちに" },
  ],
  answered: false,
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("Practice (web): Meanwhile", () => {
  function renderPractice(language: "en" | "ja-furigana") {
    let session: PracticeSession = { id: "practice-1", state: "in_progress", skipped: 0, exercises: [sentence] };
    const posts: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.method === "GET") return json(session);
      const body = (await request.json()) as { exerciseId?: string };
      posts.push(body);
      if (body.exerciseId === undefined) return json(session);
      session = {
        ...session,
        state: "complete",
        results: { total: 1, correct: 0 },
        exercises: [
          {
            ...sentence,
            answered: true,
            correct: false,
            chosenOptionId: "b",
            correctOptionId: "a",
            answerText: "間",
            reason: "His silence lasted from start to end.",
          },
        ],
      };
      return json({ correct: false, correctOptionId: "a", state: "complete" });
    });
    const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
    const view = render(
      <MemoryRouter>
        <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
          <Practice client={client} />
        </InterfaceLanguageProvider>
      </MemoryRouter>,
    );
    return { ...view, posts };
  }

  it("plays a run from the Start form to the missed list", async () => {
    const { posts } = renderPractice("en");
    fireEvent.click(screen.getByRole("button", { name: "Meanwhile" }));
    fireEvent.click(await screen.findByRole("button", { name: "間に" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "Meanwhile complete" });
    expect(posts[0]).toEqual({ mode: "meanwhile" });
    expect(screen.getByRole("heading", { name: "Missed expressions" })).toBeTruthy();
    expect(screen.getByText("間 — 会議の間、彼はずっと黙っていた。")).toBeTruthy();
    expect(screen.getByText("His silence lasted from start to end.")).toBeTruthy();
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    const { container } = renderPractice("ja-furigana");
    expect(unrubyfiedKanji(container)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "その間に" }));
    await screen.findByRole("button", { name: "うちに" });
    // The options are learning content, so only the rest is checked.
    container.querySelector('[role="group"]')?.remove();
    expect(unrubyfiedKanji(container)).toEqual([]);
  });
});
