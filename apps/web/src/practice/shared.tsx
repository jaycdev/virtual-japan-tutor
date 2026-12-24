// Pieces both Practice cards use: the card shape, the prompt and the progress line.
import { displayPrompt, pluralEn, useT, type ExerciseView, type PracticeView } from "@vjt/core";
import type { ReactNode } from "react";

import { T } from "@/components/Text.tsx";

/**
 * A prompt with its cloze blank kept whole. displayPrompt glues the blank to
 * its punctuation; here each run of blanks is also a nowrap span, because a
 * browser may otherwise break a long blank between two underscores at narrow
 * widths (checked at 390 px).
 */
export function PromptText({ text }: { text: string }) {
  return (
    <>
      {displayPrompt(text)
        .split(/([＿_]+)/u)
        .map((part, index) =>
          index % 2 === 1 ? (
            <span key={index} className="whitespace-nowrap">
              {part}
            </span>
          ) : (
            part
          ),
        )}
    </>
  );
}

/** The one card shape shared by the start, exercise, empty and results states (ui-plan 4.3). */
export function PracticeCard({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-5 rounded-lg border border-border bg-card p-6">{children}</div>;
}

/** "Exercise 3 of 15" and the thin bar under it. */
export function SessionProgress({ practice, current }: { practice: PracticeView; current: ExerciseView }) {
  const { language, tp } = useT();
  const answeredCount = practice.exercises.filter((ex) => ex.answered).length;
  const skipped = practice.session?.skipped ?? 0;
  // Named from the exercise on screen, not the answered count: the card keeps
  // showing an answered exercise while its feedback is up.
  const position = practice.exercises.findIndex((ex) => ex.id === current.id) + 1;
  const percent = practice.target ? Math.round((answeredCount / practice.target) * 100) : 0;
  // aria-valuetext needs plain text, so the visible line below renders <T>
  // elements and this stays a resolved string (issue #125).
  const progressText =
    tp("practice.exerciseOf", { n: Math.max(1, position), total: practice.target }) +
    (skipped > 0
      ? ` ${tp("practice.skipped", { count: skipped, plural: pluralEn(language, skipped) })}`
      : "");

  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-muted-foreground">
        <T k="practice.exerciseOf" params={{ n: Math.max(1, position), total: practice.target }} />
        {skipped > 0 ? (
          <>
            {" "}
            <T k="practice.skipped" params={{ count: skipped, plural: pluralEn(language, skipped) }} />
          </>
        ) : null}
      </p>
      <div
        role="progressbar"
        aria-label={tp("practice.progressAria")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={progressText}
        className="h-1 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
