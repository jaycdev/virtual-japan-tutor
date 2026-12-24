import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { longestStreak } from "./results.ts";
import { usePractice } from "./usePractice.ts";

const sentence = (id: string, extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
  id,
  kind: "dictation",
  itemKind: "vocabulary",
  itemRef: "",
  prompt: "今日は＿＿＿へ行きました。",
  instruction: "Type the missing word.",
  storyId: "s-1",
  sentenceIndex: 2,
  attempts: 0,
  answered: false,
  ...extra,
});

const done = (id: string, extra: Partial<PracticeExercise>) =>
  sentence(id, { answered: true, correct: false, answerText: "学校", translation: "I went to school.", ...extra });

const run = (exercises: PracticeExercise[]): PracticeSession => ({
  id: "ps-1",
  state: exercises.every((ex) => ex.answered) ? "complete" : "in_progress",
  skipped: 0,
  exercises,
});

/** Replies in order; an Error reply is a lost response. */
async function setup(...replies: unknown[]) {
  const sent: unknown[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "POST") sent.push(await request.json());
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl as unknown as typeof fetch });
  const { result } = renderHook(() => usePractice(client));
  await act(() => result.current.start(undefined, "listening_dictation"));
  return { result, sent };
}

describe("usePractice Listening Dictation", () => {
  it("names the sentence to hear, then shows what was missing", async () => {
    const finished = done("e1", { givenText: "公園", verdict: "unrecognised" });
    const { result, sent } = await setup(
      run([sentence("e1")]),
      { correct: false, verdict: "unrecognised", retry: false, state: "complete" },
      run([finished]),
    );
    expect(sent[0]).toEqual({ mode: "listening_dictation" });
    expect(result.current.current?.dictation).toEqual({ storyId: "s-1", sentenceIndex: 2, retry: false });

    await act(async () => {
      await result.current.submitText("e1", "公園");
    });
    expect(result.current.exercises[0]?.feedback).toMatchObject({
      correct: false,
      answerText: "学校",
      translation: "I went to school.",
    });
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "学校 — 今日は学校へ行きました。", english: "I went to school." },
    ]);
  });

  it("skips without counting a miss or breaking the streak", async () => {
    const right = done("e1", { correct: true });
    const skipped = done("e2", { skipped: true });
    const last = done("e3", { correct: true });
    const { result, sent } = await setup(
      run([right, sentence("e2"), last]),
      { correct: false, state: "complete" },
      run([right, skipped, last]),
    );
    await act(async () => {
      await result.current.skip("e2");
    });
    expect(sent[1]).toEqual({ exerciseId: "e2", skip: true });
    expect(result.current.exercises[1]?.feedback).toMatchObject({ skipped: true, answerText: "学校" });
    expect(longestStreak(result.current.exercises)).toBe(2);
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([]);
  });

  it("does not send a skip again when only its reply was lost", async () => {
    const { result, sent } = await setup(
      run([sentence("e1")]),
      new Error("lost"),
      run([done("e1", { skipped: true })]),
    );
    await act(async () => {
      await result.current.skip("e1");
    });
    expect(result.current.error).not.toBeNull();
    await act(() => result.current.retry());
    expect(sent).toHaveLength(2);
    expect(result.current.exercises[0]?.feedback?.skipped).toBe(true);
    expect(result.current.state).toBe("done");
  });
});
