import type { ApiClient, MiningSentence } from "@vjt/api-client";
import { useEffect, useRef, useState } from "react";
import { useInterfaceLanguage } from "../i18n/context.ts";
import { apiFailure, renderFailure, UNREACHABLE_FAILURE, type Failure } from "../i18n/failure.ts";

/** How long the text must rest before it is split again, while the Learner types. */
export const TOKENIZE_DEBOUNCE_MS = 400;

export type MiningTokensState =
  /** There is no text to split yet. */
  | { status: "idle" }
  /** The text changed and its words are not back yet (or the typing has not rested). */
  | { status: "loading" }
  | { status: "ready"; sentence: MiningSentence }
  | { status: "error"; message: string };

type Held = { key: string; sentence: MiningSentence } | { key: string; failure: Failure };

/**
 * The words of a sentence the Learner is typing or editing (ADR 0020): POST
 * /mining/tokenize splits the text and links it exactly the way a Story sentence
 * is, so the picker can offer its words as Target Words. The server owns the
 * splitting; this only asks again when the (trimmed) text changes, after it has
 * rested for `delayMs`. The first text is asked for at once. Answers for text
 * the Learner has since changed are dropped, so the words on offer always belong
 * to the text on screen. Like the other hooks it never rejects.
 */
export function useMiningTokens(client: ApiClient, text: string, delayMs = TOKENIZE_DEBOUNCE_MS): MiningTokensState {
  const { language } = useInterfaceLanguage();
  const trimmed = text.trim();
  const [held, setHeld] = useState<Held | null>(null);
  // Whether anything has been asked for yet: the first ask does not wait.
  const asked = useRef(false);

  useEffect(() => {
    if (trimmed === "") return;
    let cancelled = false;
    const timer = setTimeout(
      () => {
        asked.current = true;
        client
          .POST("/mining/tokenize", { body: { text: trimmed } })
          .then(({ data, error, response }) => {
            if (cancelled) return;
            if (data) setHeld({ key: trimmed, sentence: data });
            else setHeld({ key: trimmed, failure: apiFailure(error, response.status) });
          })
          .catch(() => {
            if (!cancelled) setHeld({ key: trimmed, failure: UNREACHABLE_FAILURE });
          });
      },
      asked.current ? delayMs : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, trimmed, delayMs]);

  if (trimmed === "") return { status: "idle" };
  if (!held || held.key !== trimmed) return { status: "loading" };
  if ("sentence" in held) return { status: "ready", sentence: held.sentence };
  return { status: "error", message: renderFailure(language, held.failure) };
}
