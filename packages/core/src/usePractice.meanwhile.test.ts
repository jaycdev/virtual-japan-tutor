import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { usePractice } from "./usePractice.ts";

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

const finished: PracticeExercise = {
  ...sentence,
  itemRef: "101",
  answered: true,
  correct: false,
  chosenOptionId: "b",
  correctOptionId: "a",
  answerText: "間",
  reason: "His silence lasted from start to end.",
};

const run = (ex: PracticeExercise): PracticeSession => ({
  id: "ps-1",
  state: ex.answered ? "complete" : "in_progress",
  skipped: 0,
  exercises: [ex],
});

describe("usePractice Meanwhile", () => {
  it("starts the mode and lists what was missed", async () => {
    const replies = [run(sentence), { correct: false, correctOptionId: "a", state: "complete" }, run(finished)];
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

    await act(() => result.current.start(undefined, "meanwhile"));
    expect(sent[0]).toEqual({ mode: "meanwhile" });
    expect(result.current.current?.confusable).toEqual({ cue: "He stayed silent for the whole meeting." });

    await act(() => result.current.answer("e1", "b"));
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.name).toBe("practice.meanwhile");
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "間 — 会議の間、彼はずっと黙っていた。", english: "His silence lasted from start to end." },
    ]);
  });
});
