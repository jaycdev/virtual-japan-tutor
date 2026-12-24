import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { usePractice } from "./usePractice.ts";

const options = [
  { id: "a", text: "school" },
  { id: "b", text: "cat" },
];

const word = (extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
  id: "e1",
  kind: "kanji_word",
  itemKind: "vocabulary",
  itemRef: "1",
  prompt: "学校",
  instruction: "Type the reading.",
  step: "reading",
  attempts: 0,
  answered: false,
  ...extra,
});

const meaningStep = () =>
  word({ step: "meaning", instruction: "Pick the meaning.", options, answerText: "がっこう", readingCorrect: true });

const finished = () => ({
  ...meaningStep(),
  answered: true,
  correct: false,
  meaning: "school",
  chosenOptionId: "b",
  correctOptionId: "a",
});

const run = (exercises: PracticeExercise[]): PracticeSession => ({
  id: "ps-1",
  state: exercises.every((ex) => ex.answered) ? "complete" : "in_progress",
  skipped: 0,
  exercises,
});

const settled = { correct: true, verdict: "correct", retry: false, step: "meaning", state: "in_progress" };

/** Replies are consumed in order; "offline" is a transport failure. */
async function setup(...replies: ([number, unknown] | "offline")[]) {
  const sent: { method: string; body?: unknown }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push({ method: request.method, ...(request.method === "POST" ? { body: await request.json() } : {}) });
    const reply = replies.shift();
    if (reply === undefined || reply === "offline") throw new Error("offline");
    return new Response(JSON.stringify(reply[1]), {
      status: reply[0],
      headers: { "content-type": "application/json" },
    });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl as unknown as typeof fetch });
  const { result } = renderHook(() => usePractice(client));
  await act(() => result.current.start(undefined, "kanji_detective"));
  return { result, sent };
}

const methods = (sent: { method: string }[]) => sent.map((s) => s.method);

describe("usePractice Kanji Detective", () => {
  it("goes from the reading step to the meaning step to the finished word", async () => {
    const { result, sent } = await setup(
      [200, run([word()])],
      [200, settled],
      [200, run([meaningStep()])],
      [200, { correct: false, correctOptionId: "a", state: "complete" }],
      [200, run([finished()])],
    );
    expect(sent[0]?.body).toEqual({ mode: "kanji_detective" });
    expect(result.current.current?.kanji).toEqual({ step: "reading", retry: false });

    await act(async () => {
      await result.current.submitText("e1", "がっこう");
    });
    expect(result.current.current?.kanji).toEqual({
      step: "meaning",
      retry: false,
      reading: "がっこう",
      readingCorrect: true,
    });
    expect(result.current.current?.feedback).toBeNull();
    expect(result.current.current?.options).toEqual(options);

    await act(() => result.current.answer("e1", "b"));
    expect(result.current.exercises[0]?.feedback).toEqual({
      chosenOptionId: "b",
      correctOptionId: "a",
      correct: false,
      answerText: "がっこう",
      meaning: "school",
      readingCorrect: true,
    });
    expect(result.current.state).toBe("done");
  });

  it("Retry after a lost reading reply does not send the reading again", async () => {
    const { result, sent } = await setup([200, run([word()])], "offline", [200, run([meaningStep()])]);
    await act(async () => {
      await result.current.submitText("e1", "がっこう");
    });
    await act(() => result.current.retry());
    expect(methods(sent)).toEqual(["POST", "POST", "GET"]);
    expect(result.current.current?.kanji?.step).toBe("meaning");
    expect(result.current.error).toBeNull();
  });

  it("Submit after a lost reading reply does not send it to the meaning step", async () => {
    const { result, sent } = await setup([200, run([word()])], "offline", [200, run([meaningStep()])]);
    await act(async () => {
      await result.current.submitText("e1", "がっこう");
    });
    await act(async () => {
      expect(await result.current.submitText("e1", "がっこう")).toBe(true);
    });
    expect(methods(sent)).toEqual(["POST", "POST", "GET"]);
  });

  it("does not send the reading again when the refresh after it failed", async () => {
    const { result, sent } = await setup(
      [200, run([word()])],
      [200, settled],
      "offline",
      [200, run([meaningStep()])],
    );
    await act(async () => {
      await result.current.submitText("e1", "がっこう");
    });
    await act(async () => {
      expect(await result.current.submitText("e1", "がっこう")).toBe(true);
    });
    expect(methods(sent)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(result.current.current?.kanji?.step).toBe("meaning");
  });

  it("sends the meaning once a refresh has shown the lost reading landed", async () => {
    const { result, sent } = await setup(
      [200, run([word()])],
      "offline",
      [200, run([meaningStep()])],
      [200, { correct: false, correctOptionId: "a", state: "complete" }],
      [200, run([finished()])],
    );
    await act(async () => {
      await result.current.submitText("e1", "がっこう");
    });
    await act(async () => {
      await result.current.refresh();
    });
    await act(() => result.current.answer("e1", "b"));
    expect(sent.at(-2)?.body).toEqual({ exerciseId: "e1", optionId: "b" });
  });

  it("Go again repeats the mode, and lists what was missed", async () => {
    const { result, sent } = await setup([200, run([finished()])], [200, run([word()])]);
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "学校（がっこう）", english: "school" },
    ]);
    await act(() => result.current.again());
    expect(sent[1]?.body).toEqual({ mode: "kanji_detective" });
  });
});
