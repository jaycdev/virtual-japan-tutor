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
  form: "plain_past",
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
    const { result, bodies } = await setup([201, run([scene("e1")])]);
    await act(() => result.current.start(undefined, "verb_pairs"));
    expect(bodies[0]).toEqual({ mode: "verb_pairs" });
    expect(result.current.mode).toBe("verb_pairs");
    expect(result.current.current?.scene).toEqual({
      cue: "The door opened",
      form: "plain_past",
      blankHasParticle: true,
      retry: false,
    });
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
    await act(() => result.current.start(undefined, "verb_pairs"));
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
    await act(() => result.current.start(undefined, "verb_pairs"));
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
    await act(() => result.current.start(undefined, "verb_pairs"));
    await act(async () => {
      expect(await result.current.submitText("e1", "あけ")).toBe(true);
    });
    expect(result.current.current?.scene?.retry).toBe(true);
    expect(result.current.current?.feedback).toBeNull();
    expect(result.current.error).not.toBeNull();
  });

  it("knows the free retry is used after a reload", async () => {
    const { result } = await setup([201, run([scene("e1", { attempts: 1 })])]);
    await act(() => result.current.start(undefined, "verb_pairs"));
    expect(result.current.current?.scene?.retry).toBe(true);
  });

  it("gives up, and reports right or wrong when the refresh fails until Retry", async () => {
    const { result, bodies } = await setup(
      [201, run([scene("e1", { attempts: 1 })])],
      [200, verdict("unrecognised", { state: "complete" })],
      "offline",
      [200, run([done("e1", { correct: false, verdict: "unrecognised", givenText: undefined })])],
    );
    await act(() => result.current.start(undefined, "verb_pairs"));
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
    await act(() => result.current.start(undefined, "verb_pairs"));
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
    await act(() => result.current.start(undefined, "verb_pairs"));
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

/** A POST whose reply was lost, then Retry: it must read the session before re-sending. */
describe("usePractice Retry", () => {
  const posts = (fetchImpl: { mock: { calls: unknown[][] } }) =>
    fetchImpl.mock.calls.map(([input]) => (input as Request).method);

  async function lose(...replies: Parameters<typeof setup>) {
    const env = await setup(...replies);
    await act(() => env.result.current.start(undefined, "verb_pairs"));
    await act(async () => {
      await env.result.current.submitText("e1", "あけ");
    });
    expect(env.result.current.error).not.toBeNull();
    return env;
  }

  it("does not re-send an answer that used the free retry", async () => {
    const { result, fetchImpl } = await lose(
      [201, run([scene("e1")])],
      "offline",
      [200, run([scene("e1", { attempts: 1 })])],
    );
    await act(() => result.current.retry());
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
    expect(result.current.current?.scene?.retry).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("shows a Scene the lost answer finished, without re-sending", async () => {
    const { result, fetchImpl } = await lose([201, run([scene("e1")])], "offline", [200, run([done("e1")])]);
    await act(() => result.current.retry());
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
    expect(result.current.exercises[0]?.feedback?.answerText).toBe("が開いた");
    expect(result.current.state).toBe("done");
  });

  it("re-sends an answer the server never took", async () => {
    const { result, bodies } = await lose(
      [201, run([scene("e1")])],
      "offline",
      [200, run([scene("e1")])],
      [200, verdict("correct", { state: "complete" })],
      [200, run([done("e1")])],
    );
    await act(() => result.current.retry());
    expect(bodies.slice(1)).toEqual([
      { exerciseId: "e1", text: "あけ" },
      { exerciseId: "e1", text: "あけ" },
    ]);
    expect(result.current.state).toBe("done");
  });

  it("keeps the answer for another Retry when the session cannot be read", async () => {
    const { result, fetchImpl } = await lose(
      [201, run([scene("e1")])],
      "offline",
      "offline",
      [200, run([scene("e1", { attempts: 1 })])],
    );
    await act(() => result.current.retry());
    expect(result.current.error).not.toBeNull();
    await act(() => result.current.retry());
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET", "GET"]);
    expect(result.current.error).toBeNull();
  });

  it("knows a granted retry counts, even if the refresh after it failed", async () => {
    const { result, bodies } = await setup(
      [201, run([scene("e1")])],
      [200, verdict("unrecognised", { retry: true })],
      "offline",
      "offline",
      [200, run([scene("e1", { attempts: 1 })])],
      [200, verdict("correct", { state: "complete" })],
      [200, run([done("e1")])],
    );
    await act(() => result.current.start(undefined, "verb_pairs"));
    await act(async () => {
      await result.current.submitText("e1", "あけ");
    });
    await act(async () => {
      await result.current.submitText("e1", "が開いた");
    });
    await act(() => result.current.retry());
    expect(bodies).toHaveLength(4);
    expect(result.current.state).toBe("done");
  });

  it("shows the refreshed session on 409 already_answered", async () => {
    const { result, fetchImpl } = await setup(
      [201, run([scene("e1"), scene("e2")])],
      [409, { code: "already_answered", message: "That exercise was already answered." }],
      [200, run([done("e1"), scene("e2")])],
    );
    await act(() => result.current.start(undefined, "verb_pairs"));
    await act(async () => {
      expect(await result.current.submitText("e1", "が開いた")).toBe(true);
    });
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
    expect(result.current.error).toBeNull();
    expect(result.current.exercises[0]?.feedback?.correct).toBe(true);
    expect(result.current.current?.id).toBe("e2");
  });

  it("with nothing unconfirmed, only re-reads the session", async () => {
    const { result, fetchImpl } = await setup([201, run([scene("e1")])], [200, run([scene("e1")])]);
    await act(() => result.current.start(undefined, "verb_pairs"));
    await act(() => result.current.retry());
    expect(posts(fetchImpl)).toEqual(["POST", "GET"]);
  });

  it("sends nothing while a Retry is in flight", async () => {
    const { result, fetchImpl } = await lose([201, run([scene("e1")])], "offline", [
      200,
      run([scene("e1", { attempts: 1 })]),
    ]);
    await act(async () => {
      const first = result.current.retry();
      expect(await result.current.submitText("e1", "が開いた")).toBe(false);
      await result.current.retry();
      await first;
    });
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
  });

  it("Submit after a lost reply does not use up the free retry", async () => {
    const { result, fetchImpl } = await lose(
      [201, run([scene("e1")])],
      "offline",
      [200, run([scene("e1", { attempts: 1 })])],
    );
    await act(async () => {
      await result.current.submitText("e1", "あけ");
    });
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
    expect(result.current.current?.scene?.retry).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("Submit sends the new text once when the server never took the lost one", async () => {
    const { result, bodies, fetchImpl } = await lose(
      [201, run([scene("e1")])],
      "offline",
      [200, run([scene("e1")])],
      [200, verdict("correct", { state: "complete" })],
      [200, run([done("e1")])],
    );
    await act(async () => {
      await result.current.submitText("e1", "が開いた");
    });
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET", "POST", "GET"]);
    expect(bodies.slice(2)).toEqual([{ exerciseId: "e1", text: "が開いた" }]);
  });

  it("Submit sends nothing when the session cannot be read after a lost reply", async () => {
    const { result, fetchImpl } = await lose(
      [201, run([scene("e1")])],
      "offline",
      "offline",
      [200, run([scene("e1", { attempts: 1 })])],
    );
    await act(async () => {
      expect(await result.current.submitText("e1", "が開いた")).toBe(false);
    });
    expect(result.current.error).not.toBeNull();
    await act(() => result.current.retry());
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET", "GET"]);
  });

  it("a first Submit posts without reading the session first", async () => {
    const { result, fetchImpl } = await setup(
      [201, run([scene("e1"), scene("e2")])],
      [200, verdict("correct")],
      [200, run([done("e1"), scene("e2")])],
    );
    await act(() => result.current.start(undefined, "verb_pairs"));
    await act(async () => {
      await result.current.submitText("e1", "が開いた");
    });
    expect(posts(fetchImpl)).toEqual(["POST", "POST", "GET"]);
  });

  it("exposes the pair's words once answered", async () => {
    const { result } = await setup([
      201,
      run([done("e1", { intransitiveWord: "開く", transitiveWord: "開ける" }), scene("e2")]),
    ]);
    await act(() => result.current.start(undefined, "verb_pairs"));
    expect(result.current.exercises[0]?.feedback?.pair).toEqual({ intransitive: "開く", transitive: "開ける" });
    expect(result.current.exercises[1]?.feedback).toBeNull();
  });
});
