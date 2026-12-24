import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createApiClient, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { flushPressConfig } from "../test/press-config.ts";
import { unrubyfiedKanji } from "./test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const freshRun = (): PracticeSession => ({
  id: "practice-1",
  state: "in_progress",
  skipped: 0,
  exercises: [
    {
      id: "e1",
      kind: "mined_word",
      itemKind: "vocabulary",
      itemRef: "",
      prompt: "駅まで＿＿＿ください。",
      instruction: "Type the missing word.",
      cue: "Please go to the station.",
      source: "Game",
      attempts: 0,
      answered: false,
    },
  ],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A server with one word to ask, or none. */
function setup(language: "en" | "ja-furigana" = "en", empty = false) {
  let session = freshRun();
  const posts: unknown[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "GET") return json(session);
    const body = (await request.json()) as { exerciseId?: string; text?: string };
    posts.push(body);
    if (body.exerciseId === undefined) {
      if (empty) return json({ code: "mined_recall_no_items", message: "Mine a sentence, then try again." }, 409);
      session = freshRun();
      return json(session);
    }
    const correct = body.text === "行って";
    const first = session.exercises[0]!;
    if (!correct && first.attempts === 0) {
      first.attempts = 1;
      return json({ correct, verdict: "unrecognised", retry: true, state: "in_progress" });
    }
    Object.assign(first, {
      answered: true,
      correct,
      givenText: body.text,
      verdict: correct ? "correct" : "unrecognised",
      answerText: "行って",
      meaning: "to go",
    });
    session.state = "complete";
    session.results = { total: 1, correct: correct ? 1 : 0 };
    return json({ correct, verdict: first.verdict, retry: false, state: "complete" });
  });
  const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
  const view = render(
    <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
      <Practice client={client} />
    </InterfaceLanguageProvider>,
  );
  return { ...view, posts };
}

const button = (name: string) => screen.getByRole("button", { name });
const press = async (name: string) => {
  await flushPressConfig();
  fireEvent.click(button(name));
};
const type = (text: string) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const submit = async (text: string) => {
  type(text);
  await press("Submit");
};
const verdict = () => screen.getByRole("status").textContent ?? "";
const settled = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

describe("mobile Practice: Mined Sentence Recall", () => {
  it("plays a run", async () => {
    const { posts } = setup();
    await press("Mined Sentence Recall");
    await screen.findByText("Please go to the station.");
    expect(posts[0]).toEqual({ mode: "mined_recall" });
    expect(screen.getByText("Source: Game")).toBeTruthy();
    expect(screen.queryByText(/to go/)).toBeNull();

    await submit("行く");
    await waitFor(() => expect(verdict()).toContain("Check the form or spelling"));
    await submit("行く");
    await settled();
    expect(verdict()).toContain("行って");
    expect(verdict()).toContain("駅まで行ってください。");
    expect(verdict()).toContain("Meaning: to go");
    await press("Continue");

    await screen.findByText("Mined Sentence Recall complete");
    expect(screen.getByText("0 of 1 correct")).toBeTruthy();
    expect(screen.getByText("行って — 駅まで行ってください。")).toBeTruthy();
    expect(button("Go again")).toBeTruthy();
  });

  it("says to mine a sentence when there is nothing to ask", async () => {
    setup("en", true);
    await press("Mined Sentence Recall");
    await screen.findByText(/Mine a sentence, then try again/);
  });

  it("in ja-furigana keeps its chrome inside ruby", async () => {
    setup("ja-furigana");
    await press("採集文の穴埋め");
    await screen.findByText("Please go to the station.");
    const chrome = () => unrubyfiedKanji(document.body, ["practice-prompt", "scene-japanese"]);
    expect(chrome()).toEqual([]);
    type("行って");
    fireEvent.click(button("送信"));
    await waitFor(() => expect(verdict()).toContain("to go"));
    expect(chrome()).toEqual([]);
  });
});
