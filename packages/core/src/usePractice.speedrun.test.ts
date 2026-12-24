import type { PracticeExercise, PracticeSession } from "@vjt/api-client";
import { createApiClient } from "@vjt/api-client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePractice } from "./usePractice.ts";

const scene = (id: string, extra: Partial<PracticeExercise> = {}): PracticeExercise => ({
  id,
  kind: "verb_pair",
  itemKind: "vocabulary",
  itemRef: "1",
  prompt: "ドア＿＿＿。",
  instruction: "Type the missing verb.",
  cue: "The door opened",
  form: "plain past",
  blankHasParticle: true,
  attempts: 0,
  answered: false,
  ...extra,
});

const done = (id: string, extra: Partial<PracticeExercise> = {}) =>
  scene(id, {
    answered: true,
    correct: true,
    verdict: "correct",
    givenText: "が開いた",
    answerText: "が開いた",
    partnerText: "を開けた",
    reason: "The door changed by itself.",
    ...extra,
  });

const run = (exercises: PracticeExercise[]): PracticeSession => ({
  id: "ps-1",
  state: exercises.every((ex) => ex.answered) ? "complete" : "in_progress",
  skipped: 0,
  exercises,
});

/** Replies are consumed in order; "offline" is a transport failure. */
async function setup(...replies: ([number, unknown] | "offline")[]) {
  const bodies: unknown[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === "POST") bodies.push(await request.json());
    const reply = replies.shift();
    if (reply === undefined || reply === "offline") throw new Error("offline");
    return new Response(JSON.stringify(reply[1]), {
      status: reply[0],
      headers: { "content-type": "application/json" },
    });
  });
  const client = createApiClient({ baseUrl: "http://127.0.0.1:8787", fetch: fetchImpl as unknown as typeof fetch });
  const { result } = renderHook(() => usePractice(client));
  return { result, bodies, fetchImpl };
}

const verdict = (v: string, extra: Record<string, unknown> = {}) => ({
  correct: v === "correct",
  verdict: v,
  retry: false,
  state: "in_progress",
  ...extra,
});

describe("usePractice Speed-Run", () => {
  afterEach(() => vi.restoreAllMocks());

  it("starts a Speed-Run and exposes its mode and Scene fields", async () => {
    const { result, bodies } = await setup([201, run([scene("e1")])], [201, run([scene("e1")])]);
    await act(() => result.current.startSpeedRun());
    expect(bodies[0]).toEqual({ mode: "verb_pairs" });
    expect(result.current.mode).toBe("verb_pairs");
    expect(result.current.current?.scene).toEqual({
      cue: "The door opened",
      form: "plain past",
      blankHasParticle: true,
      retry: false,
    });
    await act(() => result.current.startSpeedRun(7));
    expect(bodies[1]).toEqual({ mode: "verb_pairs", seed: 7 });
  });

  it("a focus session reports its mode and has no Scene", async () => {
    const { result } = await setup([
      201,
      run([{ ...scene("e1"), kind: "recognition", options: [{ id: "a", text: "x" }] }]),
    ]);
    await act(() => result.current.start());
    expect(result.current.mode).toBe("focus");
    expect(result.current.current?.scene).toBeNull();
  });

  it("submits text and takes the feedback from the refetched session", async () => {
    const { result, bodies } = await setup(
      [201, run([scene("e1"), scene("e2")])],
      [200, verdict("partner")],
      [200, run([done("e1", { correct: false, verdict: "partner", givenText: "を開けた" }), scene("e2")])],
    );
    await act(() => result.current.startSpeedRun());
    let landed: boolean | undefined;
    await act(async () => {
      landed = await result.current.submitText("e1", "を開けた");
    });
    expect(landed).toBe(true);
    expect(bodies[1]).toEqual({ exerciseId: "e1", text: "を開けた" });
    expect(result.current.exercises[0]?.feedback).toMatchObject({
      correct: false,
      verdict: "partner",
      givenText: "を開けた",
      answerText: "が開いた",
      partnerText: "を開けた",
      reason: "The door changed by itself.",
    });
    expect(result.current.current?.id).toBe("e2");
  });

  it("does not send an empty text", async () => {
    const { result, fetchImpl } = await setup([201, run([scene("e1")])]);
    await act(() => result.current.startSpeedRun());
    await act(async () => {
      expect(await result.current.submitText("e1", "")).toBe(false);
      expect(await result.current.submitText("e1", " \u3000")).toBe(false);
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("a retry verdict leaves the Scene open, even when the refresh fails", async () => {
    const { result } = await setup(
      [201, run([scene("e1")])],
      [200, verdict("unrecognised", { retry: true })],
      "offline",
    );
    await act(() => result.current.startSpeedRun());
    await act(async () => {
      expect(await result.current.submitText("e1", "あけ")).toBe(true);
    });
    expect(result.current.current?.scene?.retry).toBe(true);
    expect(result.current.current?.feedback).toBeNull();
    expect(result.current.error).not.toBeNull();
  });

  it("knows the free retry is used after a reload", async () => {
    const { result } = await setup([201, run([scene("e1", { attempts: 1 })])]);
    await act(() => result.current.startSpeedRun());
    expect(result.current.current?.scene?.retry).toBe(true);
  });

  it("gives up, and reports right or wrong when the refresh fails until Retry", async () => {
    const { result, bodies } = await setup(
      [201, run([scene("e1", { attempts: 1 })])],
      [200, verdict("unrecognised", { state: "complete" })],
      "offline",
      [200, run([done("e1", { correct: false, verdict: "unrecognised", givenText: undefined })])],
    );
    await act(() => result.current.startSpeedRun());
    await act(async () => {
      await result.current.giveUp("e1");
    });
    expect(bodies[1]).toEqual({ exerciseId: "e1", giveUp: true });
    expect(result.current.exercises[0]?.feedback).toMatchObject({ correct: false, verdict: "unrecognised" });
    expect(result.current.exercises[0]?.feedback?.answerText).toBeUndefined();
    expect(result.current.exercises[0]?.scene?.retry).toBe(false);
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.exercises[0]?.feedback?.answerText).toBe("が開いた");
  });

  it("reports a failed post as not landed", async () => {
    const { result } = await setup([201, run([scene("e1")])], "offline");
    await act(() => result.current.startSpeedRun());
    await act(async () => {
      expect(await result.current.submitText("e1", "が開いた")).toBe(false);
    });
  });

  it("times the run from the first Scene shown to the last Scene finished", async () => {
    let now = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { result } = await setup(
      [201, run([scene("e1"), scene("e2")])],
      [200, verdict("correct")],
      [200, run([done("e1"), scene("e2")])],
      [200, verdict("correct", { state: "complete" })],
      [200, run([done("e1"), done("e2")])],
    );
    await act(() => result.current.startSpeedRun());
    expect(result.current.elapsedMs).toBeNull();
    now = 5_000;
    await act(async () => {
      await result.current.submitText("e1", "が開いた");
    });
    expect(result.current.elapsedMs).toBeNull();
    now = 66_000;
    await act(async () => {
      await result.current.submitText("e2", "が開いた");
    });
    now = 99_000;
    expect(result.current.elapsedMs).toBe(65_000);
  });
});
