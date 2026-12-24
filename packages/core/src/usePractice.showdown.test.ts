import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { usePractice } from "./usePractice.ts";

const options = [
  { id: "a", text: "せいで" },
  { id: "b", text: "おかげで" },
  { id: "c", text: "くせに" },
];

const sentence = (extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
  id: "e1",
  kind: "confusable",
  itemKind: "grammar",
  itemRef: "101",
  prompt: "雨の＿＿＿、行けなかった。",
  instruction: "Pick the expression that fits.",
  cue: "I couldn't go because of the rain.",
  options,
  answered: false,
  ...extra,
});

const finished = () =>
  sentence({
    answered: true,
    correct: false,
    chosenOptionId: "b",
    correctOptionId: "a",
    answerText: "せいで",
    reason: "せいで gives the cause of a bad result.",
  });

const run = (exercises: PracticeExercise[]): PracticeSession => ({
  id: "ps-1",
  state: exercises.every((ex) => ex.answered) ? "complete" : "in_progress",
  skipped: 0,
  exercises,
});

async function setup(...replies: unknown[]) {
  const sent: unknown[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "POST") sent.push(await request.json());
    return new Response(JSON.stringify(replies.shift()), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl as unknown as typeof fetch });
  const { result } = renderHook(() => usePractice(client));
  await act(() => result.current.start(undefined, "synonym_showdown"));
  return { result, sent };
}

describe("usePractice Synonym Showdown", () => {
  it("shows the cue, then what fills the blank and why", async () => {
    const { result, sent } = await setup(
      run([sentence()]),
      { correct: false, correctOptionId: "a", state: "complete" },
      run([finished()]),
    );
    expect(sent[0]).toEqual({ mode: "synonym_showdown" });
    expect(result.current.current?.confusable).toEqual({ cue: "I couldn't go because of the rain." });
    expect(result.current.current?.scene).toBeNull();

    await act(() => result.current.answer("e1", "b"));
    expect(result.current.exercises[0]?.feedback).toEqual({
      chosenOptionId: "b",
      correctOptionId: "a",
      correct: false,
      answerText: "せいで",
      reason: "せいで gives the cause of a bad result.",
    });
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "せいで", english: "せいで gives the cause of a bad result." },
    ]);
  });
});
