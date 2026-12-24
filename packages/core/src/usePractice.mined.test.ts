import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { usePractice } from "./usePractice.ts";

const word = (extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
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
  ...extra,
});

const run = (exercises: PracticeExercise[]): PracticeSession => ({
  id: "ps-1",
  state: exercises.every((ex) => ex.answered) ? "complete" : "in_progress",
  skipped: 0,
  exercises,
});

describe("usePractice Mined Sentence Recall", () => {
  it("shows the cue and Source, then the word and its meaning", async () => {
    const finished = word({
      answered: true,
      correct: false,
      givenText: "行く",
      verdict: "unrecognised",
      answerText: "行って",
      meaning: "to go",
    });
    const replies: unknown[] = [
      run([word()]),
      { correct: false, verdict: "unrecognised", retry: true, state: "in_progress" },
      run([word({ attempts: 1 })]),
      { correct: false, verdict: "unrecognised", retry: false, state: "complete" },
      run([finished]),
    ];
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
    await act(() => result.current.start(undefined, "mined_recall"));

    expect(sent[0]).toEqual({ mode: "mined_recall" });
    expect(result.current.current?.mined).toEqual({ cue: "Please go to the station.", source: "Game", retry: false });
    await act(async () => {
      await result.current.submitText("e1", "行く");
    });
    expect(result.current.current?.mined?.retry).toBe(true);
    await act(async () => {
      await result.current.submitText("e1", "行く");
    });
    expect(result.current.exercises[0]?.feedback).toMatchObject({
      correct: false,
      answerText: "行って",
      meaning: "to go",
      givenText: "行く",
    });
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "行って — 駅まで行ってください。", english: "to go" },
    ]);
  });
});
