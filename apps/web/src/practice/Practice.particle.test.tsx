import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const sentence = (id: string, prompt: string, cue: string) => ({
  id,
  kind: "particle" as const,
  itemKind: "grammar" as const,
  itemRef: "",
  prompt,
  instruction: "Type the missing particle.",
  cue,
  attempts: 0,
  answered: false,
});

const freshRun = (): PracticeSession => ({
  id: "practice-1",
  state: "in_progress",
  skipped: 0,
  exercises: [
    sentence("e1", "公園＿＿＿散歩します。", "I take a walk in the park."),
    sentence("e2", "バス＿＿＿乗りました。", "I got on the bus."),
  ],
});

const ANSWERS: Record<string, { answerText: string; reason: string; otherAnswers?: string[] }> = {
  e1: { answerText: "を", otherAnswers: ["で"], reason: "を marks the place you move through." },
  e2: { answerText: "に", reason: "乗る takes に." },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server with two sentences to ask, or none. */
function server(empty: boolean) {
  let session = freshRun();
  const posts: unknown[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "GET") return json(session);
    const body = (await request.json()) as { exerciseId?: string; text?: string };
    posts.push(body);
    if (body.exerciseId === undefined) {
      if (empty) return json({ code: "particle_sprint_no_items", message: "Particle Sprint needs the Grammar Catalogue." }, 409);
      session = freshRun();
      return json(session);
    }
    const exercise = session.exercises.find((ex) => ex.id === body.exerciseId)!;
    if (body.text === "は") return json({ correct: false, verdict: "also_fits", retry: true, state: "in_progress" });
    const known = ANSWERS[exercise.id]!;
    const correct = body.text === known.answerText;
    const verdict = correct ? "correct" : "other_particle";
    Object.assign(exercise, { answered: true, correct, givenText: body.text, verdict, ...known });
    const done = session.exercises.every((ex) => ex.answered);
    if (done) {
      session.state = "complete";
      session.results = { total: 2, correct: session.exercises.filter((ex) => ex.correct).length };
    }
    return json({ correct, verdict, retry: false, state: session.state });
  });
  const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
  return { client, posts };
}

function setup(language: "en" | "ja-furigana" = "en", empty = false) {
  const { client, posts } = server(empty);
  const view = render(
    <MemoryRouter>
      <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
        <Practice client={client} />
      </InterfaceLanguageProvider>
    </MemoryRouter>,
  );
  return { ...view, posts };
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const verdict = () => screen.getByRole("status").textContent ?? "";
const box = () => screen.getByRole<HTMLInputElement>("textbox");
const continueFocused = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

describe("Practice (web): Particle Sprint", () => {
  it("plays a run from the keyboard", async () => {
    const user = userEvent.setup();
    const { posts } = setup();
    fireEvent.click(button("Particle Sprint"));
    await screen.findByText("I take a walk in the park.");
    expect(posts[0]).toEqual({ mode: "particle_sprint" });

    // Asked again as often as needed, with what was typed selected.
    for (let i = 0; i < 2; i++) {
      await user.keyboard("は{Enter}");
      await waitFor(() => expect(verdict()).toContain("That can fit too, but another particle is wanted"));
      await waitFor(() => expect(box().selectionEnd).toBe(1));
      expect(box().selectionStart).toBe(0);
    }
    await user.keyboard("を{Enter}");
    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("公園を散歩します。");
    expect(verdict()).toContain("を marks the place you move through.");
    expect(verdict()).toContain("Also accepted: で");
    await user.keyboard("{Enter}");

    await screen.findByText("I got on the bus.");
    expect(verdict()).toBe("");
    await user.keyboard("で{Enter}");
    await continueFocused();
    expect(verdict()).toContain("Not quite");
    expect(verdict()).toContain("バスに乗りました。");
    expect(verdict()).not.toContain("Also accepted");
    await user.keyboard("{Enter}");

    await screen.findByRole("heading", { name: "Particle Sprint complete" });
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("に — バスに乗りました。")).toBeTruthy();
    expect(screen.getByText("乗る takes に.")).toBeTruthy();
    expect(button("Go again")).toBeTruthy();
  });

  it("says why there is nothing to ask", async () => {
    setup("en", true);
    fireEvent.click(button("Particle Sprint"));
    await screen.findByText(/needs the Grammar Catalogue/);
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    const user = userEvent.setup();
    const { container } = setup("ja-furigana");
    fireEvent.click(button("助詞スプリント"));
    await screen.findByText("I take a walk in the park.");
    // The sentences and the reason are learning content.
    const chrome = () => unrubyfiedKanji(container).filter((text) => !/[＿。.]/u.test(text));
    expect(chrome()).toEqual([]);
    await user.keyboard("は{Enter}");
    await waitFor(() => expect(box().selectionEnd).toBe(1));
    expect(chrome()).toEqual([]);
    await user.keyboard("を{Enter}");
    await waitFor(() => expect(verdict()).toContain("move through"));
    expect(chrome()).toEqual([]);
  });
});
