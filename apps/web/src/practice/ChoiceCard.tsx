// One Exercise answered by picking an option (ui-plan 4.3):
//
//   1-9       choose that option (it is submitted at once, like a click)
//   Enter     submit the focused option, or Continue once an answer has landed
//   Arrows    move between options (Home and End jump to the ends)
//
// Each new Exercise puts focus on its first option, and an answer that lands
// moves focus to Continue, so the next key always does something useful. The
// feedback line is a polite live region that is always in the DOM, so a screen
// reader announces the verdict as it appears.
import {
  exerciseInstructionKey,
  translatePlain,
  useT,
  type ExerciseView,
  type InterfaceLanguage,
  type PracticeView,
} from "@vjt/core";
import { ChevronRight, CircleCheck, CircleX } from "lucide-react";
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";
import { ErrorState } from "@/components/states";
import { cn } from "@/lib/utils";
import { PracticeCard, PromptText, SessionProgress } from "./shared.tsx";

/**
 * Where the Practice key shortcuts must not reach: text entry, and any dialog,
 * sheet or menu (the Radix dialog behind the 390 px nav sheet, for one).
 */
const BLOCKED_KEY_TARGETS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

export function ChoiceCard({
  practice,
  current,
  onContinue,
  onRetry,
  onAnswer,
  prompt,
  verdict,
}: {
  practice: PracticeView;
  current: ExerciseView;
  onContinue: () => void;
  onRetry: () => void;
  onAnswer: (exerciseId: string, optionId: string) => void;
  /** Replaces the prompt line. */
  prompt?: ReactNode;
  /** Replaces the feedback line's words once answered. */
  verdict?: ReactNode;
}) {
  const { language } = useT();
  const feedback = current.feedback;
  // Settled once the answer landed; pending covers the request in flight, so a
  // double press cannot post the same answer twice.
  const settled = feedback !== null;
  const locked = settled || practice.pending;

  const continueRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const instructionId = useId();
  const promptTextId = useId();

  // Focus follows the session: the first option of each new Exercise, and
  // Continue once an answer lands. Continue moves on the next frame, after the
  // verdict text is in the live region, so a screen reader does not drop the
  // status when focus moves. Keyed on the exercise and the settled flag, so a
  // retry or a refresh does not move focus.
  useEffect(() => {
    if (!settled) {
      optionRefs.current[0]?.focus();
      return;
    }
    const frame = requestAnimationFrame(() => {
      // Only if focus is still where the answer left it. If the Learner has
      // moved on (a link, the nav sheet), the frame must not pull focus back.
      const active = document.activeElement;
      if (active === null || active === document.body || optionRefs.current.includes(active as HTMLButtonElement)) {
        continueRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [current.id, settled]);

  // Enter and the number keys are the screen's while an exercise is up, but
  // only from places they belong to: the body, an option, or Continue. A key
  // typed in an input, in a dialog or sheet, or on a link or button elsewhere
  // on the page (the sidebar, Log out, an ErrorState Retry) is left alone.
  // Enter submits the focused option, or continues once settled. The handler
  // calls preventDefault, so the keypress cannot also click the button focus has
  // just moved to (which would skip past the feedback).
  useEffect(() => {
    function keyIsOurs(target: EventTarget | null): boolean {
      if (target === document.body) return true;
      if (!(target instanceof Element)) return false;
      if (target.closest(BLOCKED_KEY_TARGETS)) return false;
      return target === continueRef.current || optionRefs.current.includes(target as HTMLButtonElement);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!keyIsOurs(event.target)) return;
      if (settled) {
        if (event.key === "Enter" && !event.repeat && !practice.pending) {
          event.preventDefault();
          onContinue();
        }
        return;
      }
      if (practice.pending) return;
      // A held Enter that submitted the step before must not pick an option.
      if (event.key === "Enter" && event.repeat) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter") {
        const focused = optionRefs.current.findIndex((el) => el !== null && el === event.target);
        const option = focused >= 0 ? current.options[focused] : undefined;
        if (option) {
          event.preventDefault();
          onAnswer(current.id, option.id);
        }
        return;
      }
      if (/^[1-9]$/.test(event.key)) {
        const option = current.options[Number(event.key) - 1];
        if (option) {
          event.preventDefault();
          onAnswer(current.id, option.id);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settled, practice.pending, current, onAnswer, onContinue]);

  // Arrow keys move focus between options without answering.
  function onGroupKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const count = current.options.length;
    const index = optionRefs.current.findIndex((el) => el !== null && el === document.activeElement);
    if (index < 0 || count === 0) return;
    let next: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % count;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index - 1 + count) % count;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = count - 1;
    if (next === null) return;
    event.preventDefault();
    optionRefs.current[next]?.focus();
  }

  // English keeps the server's own sentence; Japanese renders the table entry
  // through <T> so it carries furigana (issue #125).
  const instructionKey = language === "en" ? null : exerciseInstructionKey(current.kind, current.kanji?.step);

  return (
    <div className="flex flex-col gap-4">
      <SessionProgress practice={practice} current={current} />
      <PracticeCard>
        <div className="flex flex-col gap-3">
          <p id={instructionId} className="text-small text-muted-foreground">
            {instructionKey === null ? current.instruction : <T k={instructionKey} />}
          </p>
          {prompt === undefined ? (
            <p id={promptTextId} lang="ja" className="font-serif text-display text-foreground">
              <PromptText text={current.prompt} />
            </p>
          ) : (
            <div id={promptTextId} className="flex flex-col gap-3">
              {prompt}
            </div>
          )}
        </div>
        {/* Named by the instruction and the prompt together, so the group reads
            "What does this mean? 学", not just the instruction. */}
        <div
          role="group"
          aria-labelledby={`${instructionId} ${promptTextId}`}
          onKeyDown={onGroupKeyDown}
          className="flex flex-col gap-2"
        >
          {current.options.map((opt, index) => {
            const chosen = feedback !== null && feedback.chosenOptionId === opt.id;
            const right = feedback !== null && feedback.correctOptionId === opt.id;
            return (
              <OptionButton
                key={opt.id}
                innerRef={(el) => {
                  optionRefs.current[index] = el;
                }}
                index={index}
                label={opt.text}
                state={feedback === null ? "open" : right ? "correct" : chosen ? "wrong" : "dim"}
                locked={locked}
                onChoose={() => {
                  if (!locked) onAnswer(current.id, opt.id);
                }}
              />
            );
          })}
        </div>
        {/* The verdict is a polite live region that is always mounted, so the
            screen reader announces it as the text arrives. The min height keeps
            the card from jumping when feedback appears. */}
        <div role="status" aria-live="polite" className="flex min-h-6 flex-nowrap items-start gap-2">
          {feedback ? (
            <>
              {feedback.correct ? (
                <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
              ) : (
                <CircleX aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
              )}
              {verdict ?? (
                <span
                  className={cn(
                    "min-w-0 text-body font-semibold",
                    feedback.correct ? "text-success" : "text-destructive",
                  )}
                >
                  {feedbackLine(current, feedback, language)}
                </span>
              )}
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

/**
 * The feedback line. A miss names the right answer outright, so the Learner
 * does not have to find a marker on the option list.
 */
function feedbackLine(
  current: ExerciseView,
  feedback: NonNullable<ExerciseView["feedback"]>,
  lang: InterfaceLanguage,
): string {
  if (feedback.correct) return translatePlain(lang, "practice.correct");
  const answer = current.options.find((opt) => opt.id === feedback.correctOptionId)?.text;
  return answer
    ? translatePlain(lang, "practice.notQuiteAnswer", { answer })
    : translatePlain(lang, "practice.notQuite");
}

function OptionButton({
  innerRef,
  index,
  label,
  state,
  locked,
  onChoose,
}: {
  innerRef: (el: HTMLButtonElement | null) => void;
  index: number;
  label: string;
  state: "open" | "correct" | "wrong" | "dim";
  locked: boolean;
  onChoose: () => void;
}) {
  // aria-current marks the right option for a screen reader once the answer
  // lands, without changing the button's accessible name.
  const border =
    state === "correct"
      ? "border-success text-success"
      : state === "wrong"
        ? "border-destructive text-destructive"
        : "border-border text-foreground";
  return (
    <button
      ref={innerRef}
      type="button"
      aria-keyshortcuts={String(index + 1)}
      aria-current={state === "correct" ? "true" : undefined}
      aria-disabled={locked || undefined}
      onClick={onChoose}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-lg border bg-background px-4 py-3 text-left text-body outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        border,
        locked ? "cursor-default" : "hover:bg-accent",
        state === "dim" && "opacity-50",
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-md border border-border text-caption text-muted-foreground"
      >
        {index + 1}
      </span>
      <span className="flex-1">{label}</span>
      {state === "correct" ? <CircleCheck aria-hidden="true" className="size-5 shrink-0" /> : null}
      {state === "wrong" ? <CircleX aria-hidden="true" className="size-5 shrink-0" /> : null}
    </button>
  );
}
