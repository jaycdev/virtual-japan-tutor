// One Exercise answered by typing: the prompt, a text box and the verdict. The
// keyboard rules:
//
//   Enter     submit the text, or Continue once an answer has landed
//
// An Enter that only confirms an IME conversion never submits. Each new
// Exercise puts focus in the box, a free retry selects what was typed, and a
// finished one moves focus to Continue.
import type { ExerciseView, PracticeView } from "@vjt/core";
import { ChevronRight, CircleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { T } from "@/components/Text.tsx";
import { ErrorState } from "@/components/states";
import { PracticeCard, SessionProgress } from "./shared.tsx";

/** What a screen does for a typed card. */
export interface TypedActions {
  onContinue: () => void;
  onRetry: () => void;
  onSubmit: (text: string) => void;
  onGiveUp: () => void;
}

export function TypedCard({
  practice,
  current,
  retry,
  alsoFits = false,
  prompt,
  describedBy,
  verdict,
  onContinue,
  onRetry,
  onSubmit,
  onGiveUp,
  onSkip,
}: TypedActions & {
  /** Adds a Skip button (Listening Dictation). */
  onSkip?: () => void;
  practice: PracticeView;
  current: ExerciseView;
  /** The free retry is used and the answer is still open. */
  retry: boolean;
  /** The last answer could fit but isn't wanted (Particle Sprint). */
  alsoFits?: boolean;
  prompt: ReactNode;
  /** Ids in `prompt` that describe the text box. */
  describedBy: string;
  /** Shown once the exercise is finished. */
  verdict: ReactNode;
}) {
  const settled = current.feedback !== null;
  const { pending } = practice;
  // Tagged with its exercise, so the next one starts with an empty box.
  const [draft, setDraft] = useState({ id: current.id, text: "" });
  const text = draft.id === current.id ? draft.text : "";
  const blocked = settled || pending || text.trim() === "";

  const cardRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const continueRef = useRef<HTMLButtonElement | null>(null);
  const inputId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, [current.id]);

  useEffect(() => {
    if (!retry && !alsoFits) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [current.id, retry, alsoFits]);

  // On the next frame, so the verdict is in the live region before focus moves,
  // and only if the Learner has not moved elsewhere on the page.
  useEffect(() => {
    if (!settled) return;
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || cardRef.current?.contains(active)) {
        continueRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [current.id, settled]);

  // Enter continues from the body or Continue. A held Enter is swallowed, so the
  // one that submitted cannot also press the button focus has just moved to.
  useEffect(() => {
    if (!settled) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Enter" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target !== document.body && event.target !== continueRef.current) return;
      event.preventDefault();
      if (!event.repeat && !pending) onContinue();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settled, pending, onContinue]);

  function onInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    // Safari sends this keydown after compositionend, with only keyCode 229 to
    // say it belonged to the IME.
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && !blocked) onSubmit(text);
  }

  return (
    <div ref={cardRef} className="flex flex-col gap-4">
      <SessionProgress practice={practice} current={current} />
      <PracticeCard>
        <div className="flex flex-col gap-3">{prompt}</div>
        <div className="flex flex-col gap-2">
          <label htmlFor={inputId} className="text-small font-medium text-foreground">
            <T k="practice.answerLabel" />
          </label>
          {/* Read-only rather than disabled, so focus stays put. */}
          <Input
            ref={inputRef}
            id={inputId}
            lang="ja"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={100}
            aria-describedby={describedBy}
            readOnly={settled || pending}
            value={text}
            onChange={(event) => setDraft({ id: current.id, text: event.target.value })}
            onKeyDown={onInputKeyDown}
          />
          {settled ? null : (
            <div className="flex flex-wrap justify-end gap-2">
              {onSkip ? (
                <Button variant="ghost" disabled={pending} onClick={onSkip}>
                  <T k="practice.skip" />
                </Button>
              ) : null}
              <Button variant="ghost" disabled={pending} onClick={onGiveUp}>
                <T k="practice.showAnswer" />
              </Button>
              <Button disabled={blocked} onClick={() => onSubmit(text)}>
                <T k="practice.submit" />
              </Button>
            </div>
          )}
        </div>
        {/* Always mounted, so a screen reader announces the verdict as it arrives. */}
        <div role="status" aria-live="polite" className="flex min-h-6 items-start gap-2">
          {settled ? (
            verdict
          ) : retry || alsoFits ? (
            <>
              <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-foreground" />
              <span className="text-body font-semibold text-foreground">
                <T k={alsoFits ? "practice.particleAlsoFits" : "practice.checkSpelling"} />
              </span>
            </>
          ) : null}
        </div>
        {practice.error ? <ErrorState message={practice.error} onRetry={onRetry} /> : null}
        {settled ? (
          <div className="flex justify-end">
            <Button ref={continueRef} onClick={onContinue}>
              <T k="practice.continue" />
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </PracticeCard>
    </div>
  );
}
