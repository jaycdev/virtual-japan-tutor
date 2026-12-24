import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PRACTICE_MODES } from "./practiceModes.ts";
import { usePractice } from "./usePractice.ts";

const sentence = (extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
  id: "e1",
  kind: "particle",
  itemKind: "grammar",
  itemRef: "",
  prompt: "公園＿＿＿散歩します。",
  instruction: "Type the missing particle.",
  cue: "I take a walk in the park.",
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

const alsoFits = { correct: false, verdict: "also_fits", retry: true, state: "in_progress" };
const unrecognised = { correct: false, verdict: "unrecognised", retry: true, state: "in_progress" };

/** Replies in order; an Error is a reply that never arrives. */
function serve(replies: unknown[]) {
  const sent: unknown[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "POST") sent.push(await request.json());
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl as unknown as typeof fetch });
  return { client, sent };
}

describe("usePractice Particle Sprint", () => {
  it("says a particle also fits, then shows the answer and the others", async () => {
    const finished = sentence({
      answered: true,
      correct: false,
      givenText: "に",
      verdict: "other_particle",
      answerText: "を",
      otherAnswers: ["で"],
      reason: "を marks the place you move through.",
    });
    const { client, sent } = serve([
      run([sentence()]),
      alsoFits,
      run([sentence()]),
      { correct: false, verdict: "other_particle", retry: false, state: "complete" },
      run([finished]),
    ]);
    const { result } = renderHook(() => usePractice(client));
    await act(() => result.current.start(undefined, "particle_sprint"));
    expect(sent[0]).toEqual({ mode: "particle_sprint" });
    expect(result.current.current?.particle).toEqual({ cue: "I take a walk in the park.", retry: false, alsoFits: false });
    await act(async () => {
      await result.current.submitText("e1", "は");
    });
    expect(result.current.current?.particle).toMatchObject({ retry: false, alsoFits: true });
    await act(async () => {
      await result.current.submitText("e1", "に");
    });
    expect(result.current.exercises[0]?.feedback).toMatchObject({
      correct: false,
      verdict: "other_particle",
      answerText: "を",
      otherAnswers: ["で"],
      reason: "を marks the place you move through.",
      givenText: "に",
    });
    const mode = PRACTICE_MODES.find((m) => m.mode === result.current.mode);
    expect(mode?.missed(result.current.exercises)).toEqual([
      { key: "e1", japanese: "を — 公園を散歩します。", english: "を marks the place you move through." },
    ]);
  });

  // "Also fits" uses no try, so it must not make a later lost reply look unsent:
  // sending that one again would be a second unrecognised text, and a miss.
  it("does not resend a try whose reply was lost after an also-fits", async () => {
    const { client, sent } = serve([
      run([sentence()]),
      alsoFits,
      run([sentence()]),
      new Error("lost"),
      run([sentence({ attempts: 1 })]),
    ]);
    const { result } = renderHook(() => usePractice(client));
    await act(() => result.current.start(undefined, "particle_sprint"));
    await act(async () => {
      await result.current.submitText("e1", "は");
    });
    await act(async () => {
      await result.current.submitText("e1", "や");
    });
    expect(result.current.error).not.toBeNull();
    await act(() => result.current.retry());
    expect(sent).toHaveLength(3);
    expect(result.current.error).toBeNull();
    expect(result.current.current?.particle).toMatchObject({ retry: true, alsoFits: false });
  });

  it("asks again when the also-fits reply was lost", async () => {
    const { client, sent } = serve([
      run([sentence()]),
      new Error("lost"),
      run([sentence()]),
      alsoFits,
      run([sentence()]),
    ]);
    const { result } = renderHook(() => usePractice(client));
    await act(() => result.current.start(undefined, "particle_sprint"));
    await act(async () => {
      await result.current.submitText("e1", "は");
    });
    await act(() => result.current.retry());
    expect(sent).toHaveLength(3);
    expect(result.current.current?.particle?.alsoFits).toBe(true);
  });

  it("still counts an unrecognised try after an also-fits", async () => {
    const { client } = serve([run([sentence()]), unrecognised, run([sentence({ attempts: 1 })]), alsoFits, run([sentence({ attempts: 1 })])]);
    const { result } = renderHook(() => usePractice(client));
    await act(() => result.current.start(undefined, "particle_sprint"));
    await act(async () => {
      await result.current.submitText("e1", "や");
    });
    await act(async () => {
      await result.current.submitText("e1", "は");
    });
    expect(result.current.current?.particle).toMatchObject({ retry: true, alsoFits: true });
  });
});
