import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { createApiClient, type PracticeExercise, type PracticeSession } from "@vjt/api-client";
import { InterfaceLanguageProvider } from "@vjt/core";

import { unrubyfiedKanji } from "../test/kanjiCoverage.ts";
import { Practice } from "./Practice.tsx";

const SCENES = [
  { id: "ex-1", prompt: "風が強くて、ドア＿＿＿。", answer: "が開いた", partner: "を開けた", cue: "The door opened", particle: true },
  { id: "ex-2", prompt: "私は窓を＿＿＿。", answer: "開ける", partner: "開く", cue: "I open the window", particle: false },
];

function freshRun(): PracticeSession {
  return {
    id: "practice-1",
    state: "in_progress",
    targetSize: SCENES.length,
    skipped: 0,
    exercises: SCENES.map((s, i): PracticeExercise => ({
      id: s.id,
      kind: "verb_pair",
      itemKind: "vocabulary",
      itemRef: String(i + 1),
      prompt: s.prompt,
      instruction: "Type the missing verb.",
      cue: s.cue,
      form: i === 0 ? "plain_past" : "plain_present",
      blankHasParticle: s.particle,
      attempts: 0,
      answered: false,
    })),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Practice (web): Speed-Run", () => {
  let session: PracticeSession;
  let posts: { path: string; body: unknown }[];
  let failRefresh: boolean;
  // The server takes the next answer, but its reply never arrives.
  let loseReply: boolean;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = freshRun();
    posts = [];
    failRefresh = false;
    loseReply = false;
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === "GET") {
        if (failRefresh) throw new Error("offline");
        return json(session);
      }
      const body = (await request.json()) as { exerciseId?: string; text?: string; giveUp?: boolean };
      posts.push({ path, body });
      if (path === "/practice/sessions") {
        session = freshRun();
        return json(session, 201);
      }
      const index = SCENES.findIndex((s) => s.id === body.exerciseId);
      const scene = SCENES[index]!;
      const ex = session.exercises[index]!;
      const verdict =
        body.text === scene.answer ? "correct" : body.text === scene.partner ? "partner" : "unrecognised";
      if (verdict === "unrecognised" && !body.giveUp && ex.attempts === 0) {
        ex.attempts = 1;
        if (loseReply) {
          loseReply = false;
          throw new Error("offline");
        }
        return json({ correct: false, verdict, retry: true, state: session.state });
      }
      Object.assign(ex, {
        answered: true,
        correct: verdict === "correct",
        verdict,
        givenText: body.text,
        answerText: scene.answer,
        partnerText: scene.partner,
        reason: "Only one of them fits here.",
        // Both Scenes are from one pair.
        intransitiveWord: "開く",
        transitiveWord: "開ける",
      });
      if (session.exercises.every((e) => e.answered)) {
        session.state = "complete";
        session.results = { total: 2, correct: session.exercises.filter((e) => e.correct).length };
      }
      if (loseReply) {
        loseReply = false;
        throw new Error("offline");
      }
      return json({ correct: ex.correct, verdict, retry: false, state: session.state });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  function renderPractice(language: "en" | "ja-furigana" = "en", seed?: number) {
    const client = createApiClient({ baseUrl: "http://localhost", fetch: fetchMock as unknown as typeof fetch });
    return render(
      <MemoryRouter>
        <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
          <Practice client={client} seed={seed} />
        </InterfaceLanguageProvider>
      </MemoryRouter>,
    );
  }

  const input = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Your answer" });
  const answers = () => posts.filter((p) => p.path.endsWith("/answers"));
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const verdict = () => screen.getByRole("status").textContent ?? "";
  const start = async () => {
    fireEvent.click(button("Speed-Run"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
  };
  const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
  const enter = () => fireEvent.keyDown(input(), { key: "Enter", keyCode: 13 });
  const continueFocused = () => waitFor(() => expect(document.activeElement).toBe(button("Continue")));

  it("offers the Speed-Run beside the usual session", async () => {
    renderPractice();
    expect(button("Start a practice session")).toBeTruthy();
    expect(screen.getByText(/one short scene at a time/)).toBeTruthy();
    await start();
    expect(posts[0]?.body).toEqual({ mode: "verb_pairs" });
  });

  it("shows a Scene with a focused, plain Japanese text box", async () => {
    renderPractice();
    await start();
    expect(screen.getByText("Type the missing verb.")).toBeTruthy();
    expect(screen.getByText("The door opened")).toBeTruthy();
    expect(screen.getByText("plain past")).toBeTruthy();
    expect(screen.getByText("include the particle")).toBeTruthy();
    const box = input();
    expect(document.activeElement).toBe(box);
    for (const [name, value] of [
      ["lang", "ja"],
      ["autocomplete", "off"],
      ["autocorrect", "off"],
      ["autocapitalize", "off"],
      ["spellcheck", "false"],
      ["maxlength", "100"],
    ] as const) {
      expect(box.getAttribute(name), name).toBe(value);
    }
    expect(button("Submit").disabled).toBe(true);
    enter();
    expect(answers()).toHaveLength(0);
    type("が");
    expect(button("Submit").disabled).toBe(false);
  });

  it.each([
    ["while composing", { isComposing: true, keyCode: 13 }],
    ["as Safari reports it after composition", { keyCode: 229 }],
  ])("does not submit on an Enter that confirms an IME conversion (%s)", async (_, init) => {
    renderPractice();
    await start();
    type("が開いた");
    fireEvent.keyDown(input(), { key: "Enter", ...init });
    expect(answers()).toHaveLength(0);
    enter();
    await waitFor(() => expect(answers()).toHaveLength(1));
  });

  it("plays a whole run from the keyboard and shows the results", async () => {
    let now = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const user = userEvent.setup();
    renderPractice();
    await start();

    // Digits are part of the text, not option shortcuts.
    await user.keyboard("1");
    expect(input().value).toBe("1");
    await user.clear(input());
    await user.keyboard("が開いた{Enter}");

    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(verdict()).toContain("風が強くて、ドアが開いた。");
    // The Enter that submitted did not also continue.
    expect(screen.getByText("Exercise 1 of 2")).toBeTruthy();
    await user.keyboard("{Enter}");

    await waitFor(() => expect(screen.getByText("Exercise 2 of 2")).toBeTruthy());
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("");
    expect(screen.queryByText("include the particle")).toBeNull();
    now = 65_000;
    await user.keyboard("開く{Enter}");
    await continueFocused();
    expect(verdict()).toContain("That is the other verb of the pair");
    expect(verdict()).toContain("私は窓を開ける。");
    expect(verdict()).toContain("Right verb: 開ける · Other verb: 開く");
    expect(verdict()).toContain("Only one of them fits here.");
    await user.keyboard("{Enter}");

    const heading = await screen.findByRole("heading", { name: "Speed-Run complete" });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText("1 of 2 correct")).toBeTruthy();
    expect(screen.getByText("Time: 1:05")).toBeTruthy();
    expect(screen.getByText("Longest streak: 1")).toBeTruthy();
    expect(screen.getByText("開く / 開ける")).toBeTruthy();
    expect(screen.queryByText("私は窓を開ける。")).toBeNull();
    expect(screen.queryByText(/Focus Set/)).toBeNull();

    fireEvent.click(button("Go again"));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts.at(-1)?.body).toEqual({ mode: "verb_pairs" });
  });

  it("gives one retry with the text selected, then shows the answer", async () => {
    renderPractice();
    await start();
    type("あけた");
    fireEvent.click(button("Submit"));
    await waitFor(() => expect(verdict()).toBe("Check the form or spelling"));
    await waitFor(() => expect(document.activeElement).toBe(input()));
    expect(input().value).toBe("あけた");
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 3]);
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();

    enter();
    await continueFocused();
    expect(verdict()).toContain("Not quite. Correct answer: が開いた");
    expect(verdict()).toContain("風が強くて、ドアが開いた。");
    expect(verdict()).toContain("Only one of them fits here.");
  });

  it("Show answer gives the answer, the sentence and the reason", async () => {
    renderPractice();
    await start();
    fireEvent.click(button("Show answer"));
    await continueFocused();
    expect(answers()[0]?.body).toEqual({ exerciseId: "ex-1", giveUp: true });
    expect(verdict()).toContain("Correct answer: が開いた");
    expect(verdict()).toContain("風が強くて、ドアが開いた。");
    expect(verdict()).toContain("Only one of them fits here.");
  });

  it("Retry after a failed refresh re-reads the run without using up the free retry", async () => {
    renderPractice();
    await start();
    failRefresh = true;
    type("あけた");
    enter();
    const retry = await screen.findByRole("button", { name: /retry|try again/i });
    failRefresh = false;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: /retry|try again/i })).toBeNull());
    expect(answers()).toHaveLength(1);
  });

  it("Retry after a lost reply does not use up the free retry", async () => {
    renderPractice();
    await start();
    loseReply = true;
    type("あけた");
    enter();
    fireEvent.click(await screen.findByRole("button", { name: /retry|try again/i }));
    await waitFor(() => expect(verdict()).toBe("Check the form or spelling"));
    expect(answers()).toHaveLength(1);
  });

  it("Retry after a lost reply shows the finished Scene", async () => {
    renderPractice();
    await start();
    loseReply = true;
    type("が開いた");
    enter();
    fireEvent.click(await screen.findByRole("button", { name: /retry|try again/i }));
    await continueFocused();
    expect(verdict()).toContain("Correct");
    expect(answers()).toHaveLength(1);
  });

  it("lists a pair missed twice once", async () => {
    renderPractice();
    await start();
    for (const position of [1, 2]) {
      await waitFor(() => expect(screen.getByText(`Exercise ${position} of 2`)).toBeTruthy());
      fireEvent.click(button("Show answer"));
      await continueFocused();
      fireEvent.click(button("Continue"));
    }
    await screen.findByRole("heading", { name: "Speed-Run complete" });
    expect(screen.getAllByText("開く / 開ける")).toHaveLength(1);
  });

  it("Retry on a failed start starts a Speed-Run again", async () => {
    fetchMock.mockImplementationOnce(async () => {
      throw new Error("offline");
    });
    renderPractice();
    fireEvent.click(button("Speed-Run"));
    fireEvent.click(await screen.findByRole("button", { name: /retry|try again/i }));
    await waitFor(() => expect(screen.getByText("Exercise 1 of 2")).toBeTruthy());
    expect(posts[0]?.body).toEqual({ mode: "verb_pairs" });
  });

  it("in ja-furigana names the Speed-Run and keeps its chrome inside ruby", async () => {
    const { container } = renderPractice("ja-furigana");
    fireEvent.click(button("スピードラン"));
    await screen.findByText("普通形・過去");
    expect(screen.getByText("The door opened")).toBeTruthy();
    expect(unrubyfiedKanji(container)).toEqual([]);
  });
});
