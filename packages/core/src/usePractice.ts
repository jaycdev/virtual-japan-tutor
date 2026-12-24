import type {
  ApiClient,
  PracticeExercise,
  PracticeResults,
  PracticeSession,
  PracticeSessionStart,
} from "@vjt/api-client";
import { useCallback, useMemo, useRef, useState } from "react";
import { useInterfaceLanguage } from "./i18n/context.ts";
import { exerciseInstruction, type VerbForm } from "./i18n/errorMessages.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "./i18n/failure.ts";
import type { PracticeStep } from "./kanjiDetective.ts";
import type { VerbPairWords } from "./speedRun.ts";

/**
 * State and actions behind the Practice Session screen (issue #9), shared by
 * web and mobile. The server holds the session; every answer is posted
 * immediately (it lands in the Practice Record) and the session is refetched
 * so the server stays the source of truth. The answer result carries the
 * chosen and revealed options, which are kept locally too; the session view
 * also reveals them per exercise, so a reloaded Learner sees the same
 * feedback — the view never sends the correct answer before the Learner has
 * answered.
 *
 * A Speed-Run is the same session with `verb_pair` exercises: the Learner types
 * the answer (or gives up), and a first unrecognised text leaves the Scene open
 * for one retry.
 *
 * In Kanji Detective a `kanji_word` takes two answers: the typed reading, then
 * a picked meaning.
 *
 * In Listening Dictation a `dictation` is typed like a Scene, and can also be
 * skipped, which records nothing.
 *
 * In Mined Sentence Recall a `mined_word` is typed like a Scene.
 *
 * In Particle Sprint a `particle` is typed like a Scene. A particle that could
 * also fit leaves it open without using the free retry.
 *
 * In Synonym Showdown a `confusable` is picked like any options exercise, and
 * once answered also says what fills the blank and why.
 *
 * Like the other hooks this never rejects: failures land in `error` and the
 * session stays usable. An answer request is one at a time (`pending`); a
 * session that has expired mid-answer (404) is unrecoverable and returns the
 * screen to the Start form.
 *
 * A reply can be lost after the server took the answer, so `retry`, and any new
 * answer to that exercise, reads the session before it sends anything. The
 * server took it if the exercise is finished, has used a try or is on another
 * step.
 *
 * The failure is held untranslated and rendered in the current Interface
 * Language at return time, so switching languages re-labels it without
 * touching the session (issue #125). Exercise instructions are likewise
 * rendered, not stored: switching languages re-labels the open session.
 */


/** Feedback for one answered exercise. Ids are empty only for answers the view cannot attribute to an option. */
export interface AnswerFeedback {
  chosenOptionId: string;
  correctOptionId: string;
  correct: boolean;
  /**
   * Scenes only, as are `givenText`, `partnerText`, `reason` and `pair`; both
   * ids above are then "". The texts here and below come with the refetched
   * session, so they are absent if that refetch failed.
   */
  verdict?: PracticeExercise["verdict"];
  /** What the Learner typed; absent after giving up. */
  givenText?: string;
  /** Fills the blank; in Kanji Detective, the reading. */
  answerText?: string;
  /** Kanji Detective and Mined Sentence Recall only. */
  meaning?: string;
  /** Kanji Detective only. */
  readingCorrect?: boolean;
  /** Fills the blank with the other verb of the pair. */
  partnerText?: string;
  /** In English, never translated. */
  reason?: string;
  /** Particle Sprint only: the other accepted particles. */
  otherAnswers?: string[];
  /** Listening Dictation only, as is `skipped`: the sentence's translation. */
  translation?: string;
  skipped?: boolean;
  /** The pair's dictionary words. */
  pair?: VerbPairWords;
}

type AnswerBody = { optionId: string } | { text: string } | { giveUp: true } | { skip: true };

/** What a Scene adds to its exercise. */
export interface SceneView {
  /** The English meaning, never translated. */
  cue: string;
  /** The verb form wanted; see verbFormKey. */
  form: VerbForm;
  blankHasParticle: boolean;
  /** The free retry is used and the Scene is still open. */
  retry: boolean;
}

/** What a Kanji Detective word adds to its exercise. */
export interface KanjiWordView {
  step: PracticeStep;
  /** The free retry is used and the reading is still open. */
  retry: boolean;
  /** Both from the meaning step on. */
  reading?: string;
  readingCorrect?: boolean;
}

/** What a Synonym Showdown sentence adds to its exercise. */
export interface ConfusableView {
  /** The English meaning, never translated. */
  cue: string;
}

/** What a Mined Sentence Recall word adds to its exercise. */
export interface MinedView {
  /** The translation or the word's meaning, never translated. */
  cue: string;
  source?: string;
  /** The free retry is used and the answer is still open. */
  retry: boolean;
}

/** What a Particle Sprint sentence adds to its exercise. */
export interface ParticleView {
  /** The English meaning, never translated. */
  cue: string;
  /** The free retry is used and the answer is still open. */
  retry: boolean;
  /** The last answer could fit, but another particle is wanted. */
  alsoFits: boolean;
}

/** What a Listening Dictation sentence adds to its exercise. */
export interface DictationView {
  storyId: string;
  sentenceIndex: number;
  /** The free retry is used and the answer is still open. */
  retry: boolean;
}

export type PracticeMode = NonNullable<PracticeSessionStart["mode"]>;

/** One exercise as the screen sees it. */
export interface ExerciseView {
  id: string;
  kind: PracticeExercise["kind"];
  /** "What does this mean?" / "Type the reading." and so on. */
  instruction: string;
  prompt: string;
  options: NonNullable<PracticeExercise["options"]>;
  answered: boolean;
  feedback: AnswerFeedback | null;
  /** Null except for `verb_pair`. */
  scene: SceneView | null;
  /** Null except for `kanji_word`. */
  kanji: KanjiWordView | null;
  /** Null except for `confusable`. */
  confusable: ConfusableView | null;
  /** Null except for `dictation`. */
  dictation: DictationView | null;
  /** Null except for `mined_word`. */
  mined: MinedView | null;
  /** Null except for `particle`. */
  particle: ParticleView | null;
}

export interface PracticeView {
  state: "idle" | "starting" | "active" | "done" | "error";
  /** The raw session view, once started: id, skipped count, per-exercise truth. */
  session: PracticeSession | null;
  exercises: ExerciseView[];
  /** The first unanswered exercise, or null when the session is complete. */
  current: ExerciseView | null;
  /** Present once the session is complete. */
  results: PracticeResults | null;
  /** Exercises in the session so far. The server builds them up front, so this equals the session size. */
  generated: number;
  /** The session's target size. */
  target: number;
  /** True while an answer request is in flight: the option buttons are locked. */
  pending: boolean;
  error: string | null;
  /** The kind of session last asked for, so "Go again" can repeat it. */
  mode: PracticeMode;
  /** From the session arriving to its last answer landing; null until then. */
  elapsedMs: number | null;
  /**
   * Asks the server for a session of `mode` (the usual one by default). `seed`
   * makes it deterministic (the Story deep link starts one seeded from the
   * Story id); omit it for a server-chosen seed.
   */
  start(seed?: number, mode?: PracticeMode): Promise<void>;
  /** Starts another session of the last mode and seed asked for. */
  again(): Promise<void>;
  answer(exerciseId: string, optionId: string): Promise<void>;
  /** Sends a typed answer. Empty text is not sent. Resolves true when the server took it. */
  submitText(exerciseId: string, text: string): Promise<boolean>;
  /** Shows the answer and records the exercise as incorrect. Resolves like submitText. */
  giveUp(exerciseId: string): Promise<boolean>;
  /** Finishes a dictation exercise with no record. Resolves like submitText. */
  skip(exerciseId: string): Promise<boolean>;
  /**
   * Re-fetches the session (used when an answer landed but the automatic
   * refresh after it failed). Resolves true when the session view is back in
   * step, so the screen can tell a retry that worked from one that didn't.
   */
  refresh(): Promise<boolean>;
  /**
   * The Retry button after a failed answer or refresh: re-reads the session,
   * then sends the last answer again only if the server has not taken it.
   */
  retry(): Promise<void>;
}

export function usePractice(client: ApiClient): PracticeView {
  const { language } = useInterfaceLanguage();
  const [session, setSession] = useState<PracticeSession | null>(null);
  // Chosen and revealed options per exercise, kept locally until the server's
  // session view carries the result.
  const [answers, setAnswers] = useState<Map<string, AnswerFeedback>>(() => new Map());
  const [state, setState] = useState<PracticeView["state"]>("idle");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [mode, setMode] = useState<PracticeMode>("focus");
  // Exercises whose retry the server granted, until the session view says so.
  const [retried, setRetried] = useState<ReadonlySet<string>>(() => new Set());
  // The exercise whose last answer also fits.
  const [alsoFitsId, setAlsoFitsId] = useState<string | null>(null);
  const [timing, setTiming] = useState<{ start: number; end: number | null } | null>(null);
  // Ref, not state: answer() must see the in-flight flag synchronously,
  // before React re-renders. It stops a double-click posting the same answer
  // twice (the second POST would 409 already_answered).
  const inFlight = useRef(false);
  // The answer sent without a session view that shows it, with the tries the
  // exercise had used and the step it was on before it.
  const unconfirmed = useRef<{
    exerciseId: string;
    body: AnswerBody;
    attempts: number;
    step: PracticeStep | undefined;
  } | null>(null);
  const lastStart = useRef<PracticeSessionStart>({});

  const create = useCallback(async (body: PracticeSessionStart) => {
    lastStart.current = body;
    setMode(body.mode ?? "focus");
    setState("starting");
    setFailure(null);
    try {
      const { data, error: err, response } = await client.POST("/practice/sessions", { body });
      if (!data) {
        setFailure(apiFailure(err, response.status));
        setState("error");
        return;
      }
      setAnswers(new Map());
      setRetried(new Set());
      setAlsoFitsId(null);
      unconfirmed.current = null;
      setTiming({ start: Date.now(), end: null });
      setSession(data);
      setState(data.state === "complete" ? "done" : "active");
    } catch {
      setFailure(UNREACHABLE_FAILURE);
      setState("error");
    }
  }, [client]);

  const start = useCallback(
    (seed?: number, next: PracticeMode = "focus") =>
      create({ ...(next === "focus" ? {} : { mode: next }), ...(seed === undefined ? {} : { seed }) }),
    [create],
  );

  const again = useCallback(() => create(lastStart.current), [create]);

  // Stops the clock once; later calls keep the first time.
  const finish = useCallback(() => {
    const now = Date.now();
    setTiming((prev) => (prev && prev.end === null ? { ...prev, end: now } : prev));
  }, []);

  // The session as the server has it now, or null when it could not be read.
  const reload = useCallback(async (): Promise<PracticeSession | null> => {
    if (!session) return null;
    try {
      const refreshed = await client.GET("/practice/sessions/{sessionId}", {
        params: { path: { sessionId: session.id } },
      });
      if (refreshed.data) {
        const sent = unconfirmed.current;
        const exercise = refreshed.data.exercises.find((ex) => ex.id === sent?.exerciseId);
        if (
          sent &&
          (!exercise || exercise.answered || (exercise.attempts ?? 0) > sent.attempts || exercise.step !== sent.step)
        ) {
          unconfirmed.current = null;
        }
        setSession(refreshed.data);
        setState(refreshed.data.state === "complete" ? "done" : "active");
        setFailure(null);
        if (refreshed.data.state === "complete") finish();
        return refreshed.data;
      }
      setFailure(apiFailure(refreshed.error, refreshed.response.status));
      if (refreshed.response.status === 404) {
        setSession(null);
        setState("error");
      }
      return null;
    } catch {
      setFailure(UNREACHABLE_FAILURE);
      return null;
    }
  }, [client, finish, session]);

  const refresh = useCallback(async () => (await reload()) !== null, [reload]);

  // Runs one send at a time; a second one resolves `busy` without running.
  const exclusive = useCallback(async <T,>(work: () => Promise<T>, busy: T): Promise<T> => {
    if (inFlight.current) return busy;
    inFlight.current = true;
    setPending(true);
    try {
      return await work();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, []);

  // One answer of any shape: post it, mark it, refetch. True once the server has it.
  const deliver = useCallback(
    async (exerciseId: string, body: AnswerBody): Promise<boolean> => {
      if (!session) return false;
      const before = session.exercises.find((ex) => ex.id === exerciseId);
      const attempts = Math.max(before?.attempts ?? 0, retried.has(exerciseId) ? 1 : 0);
      unconfirmed.current = { exerciseId, body, attempts, step: before?.step };
      setFailure(null);
      setAlsoFitsId(null);
      try {
        const { data, error: err, response } = await client.POST(
          "/practice/sessions/{sessionId}/answers",
          {
            params: { path: { sessionId: session.id } },
            body: { exerciseId, ...body },
          },
        );
        if (!data) {
          // already_answered: an earlier send landed, so show what it did.
          if (response.status === 409) {
            unconfirmed.current = null;
            await reload();
            return true;
          }
          setFailure(apiFailure(err, response.status));
          if (response.status === 404) {
            // The session is gone (expired or foreign): nothing to resume.
            setSession(null);
            setState("error");
          }
          return false;
        }
        // A settled reading stays unconfirmed until the session view shows the
        // meaning step, so a failed refresh cannot lead to sending it again.
        if (data.retry || !data.step) unconfirmed.current = null;
        // Mark it before refetching, so a failing refresh still shows feedback.
        if (data.verdict === "also_fits") {
          // Uses no try, so it is not one of `retried`.
          setAlsoFitsId(exerciseId);
        } else if (data.retry) {
          setRetried((prev) => new Set(prev).add(exerciseId));
        } else if (!data.step) {
          if (data.state === "complete") finish();
          setAnswers((prev) =>
            new Map(prev).set(exerciseId, {
              chosenOptionId: "optionId" in body ? body.optionId : "",
              correctOptionId: data.correctOptionId ?? "",
              correct: data.correct,
              ...("skip" in body ? { skipped: true } : {}),
              ...(data.verdict ? { verdict: data.verdict } : {}),
            }),
          );
        }
        await reload();
        return true;
      } catch {
        setFailure(UNREACHABLE_FAILURE);
        return false;
      }
    },
    [client, finish, reload, retried, session],
  );

  // Re-reads the session before anything follows an unconfirmed answer:
  // "missing" means the server does not have it, so something may be sent.
  const recheck = useCallback(async (): Promise<"unread" | "taken" | "missing"> => {
    if (!(await reload())) return "unread";
    return unconfirmed.current === null ? "taken" : "missing";
  }, [reload]);

  const post = useCallback(
    (exerciseId: string, body: AnswerBody) =>
      exclusive(async () => {
        const sent = unconfirmed.current;
        if (sent?.exerciseId === exerciseId) {
          const status = await recheck();
          if (status !== "missing") return status === "taken";
        }
        return deliver(exerciseId, body);
      }, false),
    [deliver, exclusive, recheck],
  );

  const retry = useCallback(
    () =>
      exclusive(async () => {
        const sent = unconfirmed.current;
        if (!sent) await reload();
        else if ((await recheck()) === "missing") await deliver(sent.exerciseId, sent.body);
      }, undefined),
    [deliver, exclusive, recheck, reload],
  );

  const answer = useCallback(
    async (exerciseId: string, optionId: string) => {
      await post(exerciseId, { optionId });
    },
    [post],
  );

  const submitText = useCallback(
    async (exerciseId: string, text: string) =>
      text.trim() === "" ? false : post(exerciseId, { text }),
    [post],
  );

  const giveUp = useCallback((exerciseId: string) => post(exerciseId, { giveUp: true }), [post]);

  const skip = useCallback((exerciseId: string) => post(exerciseId, { skip: true }), [post]);

  const exercises = useMemo<ExerciseView[]>(() => {
    if (!session) return [];
    return session.exercises.map((ex) => {
      // Prefer the locally recorded answer (it is the freshest); otherwise
      // fall back to what the session view reveals for answered exercises —
      // that is all a reloaded Learner has.
      const local = answers.get(ex.id);
      // A Scene's texts are only in the session view, so keep them under the
      // locally recorded verdict.
      const revealed: AnswerFeedback | null = ex.answered
        ? {
            chosenOptionId: ex.chosenOptionId ?? "",
            correctOptionId: ex.correctOptionId ?? "",
            correct: ex.correct === true,
            ...(ex.kind === "kanji_word"
              ? { answerText: ex.answerText, meaning: ex.meaning, readingCorrect: ex.readingCorrect }
              : {}),
            ...(ex.kind === "confusable" ? { answerText: ex.answerText, reason: ex.reason } : {}),
            ...(ex.kind === "mined_word"
              ? { verdict: ex.verdict, givenText: ex.givenText, answerText: ex.answerText, meaning: ex.meaning }
              : {}),
            ...(ex.kind === "particle"
              ? {
                  verdict: ex.verdict,
                  givenText: ex.givenText,
                  answerText: ex.answerText,
                  reason: ex.reason,
                  ...(ex.otherAnswers ? { otherAnswers: ex.otherAnswers } : {}),
                }
              : {}),
            ...(ex.kind === "dictation"
              ? {
                  verdict: ex.verdict,
                  givenText: ex.givenText,
                  answerText: ex.answerText,
                  translation: ex.translation,
                  ...(ex.skipped ? { skipped: true } : {}),
                }
              : {}),
            ...(ex.kind === "verb_pair"
              ? {
                  verdict: ex.verdict,
                  givenText: ex.givenText,
                  answerText: ex.answerText,
                  partnerText: ex.partnerText,
                  reason: ex.reason,
                  ...(ex.intransitiveWord && ex.transitiveWord
                    ? { pair: { intransitive: ex.intransitiveWord, transitive: ex.transitiveWord } }
                    : {}),
                }
              : {}),
          }
        : null;
      const feedback: AnswerFeedback | null = local ? { ...revealed, ...local } : revealed;
      // The server always sends a Scene's form.
      const scene: SceneView | null =
        ex.kind === "verb_pair" && ex.form
          ? {
              cue: ex.cue ?? "",
              form: ex.form,
              blankHasParticle: ex.blankHasParticle === true,
              retry: feedback === null && ((ex.attempts ?? 0) > 0 || retried.has(ex.id)),
            }
          : null;
      const step = ex.step ?? "reading";
      const kanji: KanjiWordView | null =
        ex.kind === "kanji_word"
          ? {
              step,
              retry: feedback === null && step === "reading" && ((ex.attempts ?? 0) > 0 || retried.has(ex.id)),
              ...(ex.answerText === undefined ? {} : { reading: ex.answerText, readingCorrect: ex.readingCorrect }),
            }
          : null;
      return {
        id: ex.id,
        kind: ex.kind,
        // English keeps the server's own sentence; Japanese shows the
        // translated instruction for the exercise's kind (issue #125).
        // Rendered here, not stored, so a language switch re-labels the
        // open session without touching the server.
        instruction: exerciseInstruction(language, ex.kind, ex.instruction ?? "", ex.step),
        prompt: ex.prompt,
        options: ex.options ?? [],
        answered: ex.answered,
        feedback,
        scene,
        kanji,
        confusable: ex.kind === "confusable" ? { cue: ex.cue ?? "" } : null,
        dictation:
          ex.kind === "dictation" && ex.storyId !== undefined && ex.sentenceIndex !== undefined
            ? {
                storyId: ex.storyId,
                sentenceIndex: ex.sentenceIndex,
                retry: feedback === null && ((ex.attempts ?? 0) > 0 || retried.has(ex.id)),
              }
            : null,
        mined:
          ex.kind === "mined_word"
            ? {
                cue: ex.cue ?? "",
                ...(ex.source === undefined ? {} : { source: ex.source }),
                retry: feedback === null && ((ex.attempts ?? 0) > 0 || retried.has(ex.id)),
              }
            : null,
        particle:
          ex.kind === "particle"
            ? {
                cue: ex.cue ?? "",
                retry: feedback === null && ((ex.attempts ?? 0) > 0 || retried.has(ex.id)),
                alsoFits: feedback === null && alsoFitsId === ex.id,
              }
            : null,
      };
    });
  }, [session, answers, retried, alsoFitsId, language]);

  const current = useMemo(() => exercises.find((ex) => !ex.answered) ?? null, [exercises]);

  const error = useMemo(
    () => (failure === null ? null : renderFailure(language, failure)),
    [failure, language],
  );

  return {
    state,
    session,
    exercises,
    current,
    results: session?.results ?? null,
    generated: session?.exercises.length ?? 0,
    target: session?.targetSize ?? session?.exercises.length ?? 0,
    pending,
    error,
    mode,
    elapsedMs: timing && timing.end !== null ? timing.end - timing.start : null,
    start,
    again,
    answer,
    submitText,
    giveUp,
    skip,
    refresh,
    retry,
  };
}
