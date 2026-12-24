// One Speed-Run Scene: the sentence with its blank, what is wanted, and a text
// box. The keyboard rules:
//
//   Enter     submit the text, or Continue once an answer has landed
//
// An Enter that only confirms an IME conversion never submits. Each new Scene
// puts focus in the box, a free retry selects what was typed, and a finished
// Scene moves focus to Continue.
import {
  fillScene,
  useT,
  verbFormKey,
  type AnswerFeedback,
  type ExerciseView,
  type PracticeView,
  type SceneView,
} from "@vjt/core";
import { ChevronRight, CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { T } from "@/components/Text.tsx";
import { ErrorState } from "@/components/states";
import { cn } from "@/lib/utils";
import { PracticeCard, PromptText, SessionProgress } from "./shared.tsx";

export function SceneCard({
  practice,
  current,
  scene,
  onContinue,
  onRetry,
  onSubmit,
  onGiveUp,
}: {
  practice: PracticeView;
  current: ExerciseView;
  scene: SceneView;
  onContinue: () => void;
  onRetry: () => void;
  onSubmit: (text: string) => void;
  onGiveUp: () => void;
}) {
  const { language } = useT();
  const feedback = current.feedback;
  const settled = feedback !== null;
  const { pending } = practice;
  // Tagged with its Scene, so the next one starts with an empty box.
  const [draft, setDraft] = useState({ id: current.id, text: "" });
  const text = draft.id === current.id ? draft.text : "";
  const blocked = settled || pending || text.trim() === "";

  const cardRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const continueRef = useRef<HTMLButtonElement | null>(null);
  const inputId = useId();
  const promptId = useId();
  const cueId = useId();
  const formId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, [current.id]);

  useEffect(() => {
    if (!scene.retry) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [current.id, scene.retry]);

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

  const formKey = verbFormKey(scene.form);

  return (
    <div ref={cardRef} className="flex flex-col gap-4">
      <SessionProgress practice={practice} current={current} />
      <PracticeCard>
        <div className="flex flex-col gap-3">
          <p className="text-small text-muted-foreground">
            {language === "en" ? current.instruction : <T k="exercise.verb_pair" />}
          </p>
          <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={current.prompt} />
          </p>
          <p id={cueId} lang="en" className="text-body text-foreground">
            {scene.cue}
          </p>
          <p id={formId} className="flex flex-wrap gap-x-2 text-small text-muted-foreground">
            <span>{formKey ? <T k={formKey} /> : scene.form}</span>
            {scene.blankHasParticle ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <T k="practice.includeParticle" />
                </span>
              </>
            ) : null}
          </p>
        </div>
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
            aria-describedby={`${promptId} ${cueId} ${formId}`}
            readOnly={settled || pending}
            value={text}
            onChange={(event) => setDraft({ id: current.id, text: event.target.value })}
            onKeyDown={onInputKeyDown}
          />
          {settled ? null : (
            <div className="flex flex-wrap justify-end gap-2">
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
          {feedback ? (
            <SceneFeedback prompt={current.prompt} feedback={feedback} />
          ) : scene.retry ? (
            <>
              <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-foreground" />
              <span className="text-body font-semibold text-foreground">
                <T k="practice.checkSpelling" />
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

/**
 * The verdict in words and an icon, never colour alone. The sentence and the
 * reason arrive with the refreshed session, so they can be briefly missing.
 */
function SceneFeedback({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, verdict, givenText, answerText, partnerText, reason } = feedback;
  const Icon = correct ? CircleCheck : CircleX;
  const tone = correct ? "text-success" : "text-destructive";

  let line;
  if (correct) line = <T k="practice.correct" />;
  else if (verdict === "partner") line = <T k="practice.partnerVerb" />;
  else if (answerText === undefined) line = <T k="practice.notQuite" />;
  else
    // No typed text means the Learner asked to see the answer.
    line = (
      <T
        k={givenText === undefined ? "practice.correctAnswer" : "practice.notQuiteAnswer"}
        params={{ answer: answerText }}
      />
    );

  return (
    <>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", tone)} />
      <div className="flex min-w-0 flex-col gap-2">
        <span className={cn("text-body font-semibold", tone)}>{line}</span>
        {answerText === undefined ? null : (
          <span lang="ja" className="font-serif text-body text-foreground">
            {fillScene(prompt, answerText)}
          </span>
        )}
        {verdict === "partner" && answerText !== undefined && partnerText !== undefined ? (
          <span className="text-small text-foreground">
            <T k="practice.bothForms" params={{ answer: answerText, partner: partnerText }} />
          </span>
        ) : null}
        {correct || !reason ? null : (
          <span lang="en" className="text-small text-muted-foreground">
            {reason}
          </span>
        )}
      </div>
    </>
  );
}
