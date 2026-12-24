// The end of any Practice Mode run: score, time, longest streak and what was
// missed. Time and streak are worked out on this device and not saved.
import { formatRunTime, longestStreak, type PracticeView, type RunMode } from "@vjt/core";
import { CircleX } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";
import { PracticeCard } from "./shared.tsx";

export function RunResults({
  practice,
  mode,
  onAgain,
}: {
  practice: PracticeView;
  mode: RunMode;
  onAgain: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const missedId = useId();
  const missed = mode.missed(practice.exercises);
  // Only Listening Dictation can leave nothing to score.
  const allSkipped = practice.results?.total === 0;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <PracticeCard>
      <h2 ref={headingRef} tabIndex={-1} className="text-title font-semibold text-foreground outline-none">
        <T k={mode.complete} />
      </h2>
      {allSkipped ? (
        <p className="text-body text-muted-foreground">
          <T k="practice.allSkipped" />
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-1 text-body text-muted-foreground">
            <li>
              <T
                k="practice.runScore"
                params={{ correct: practice.results?.correct ?? 0, total: practice.results?.total ?? 0 }}
              />
            </li>
            {practice.elapsedMs === null ? null : (
              <li>
                <T k="practice.runTime" params={{ time: formatRunTime(practice.elapsedMs) }} />
              </li>
            )}
            <li>
              <T k="practice.runStreak" params={{ count: longestStreak(practice.exercises) }} />
            </li>
          </ul>
          {missed.length > 0 ? (
            <section className="flex flex-col gap-3" aria-labelledby={missedId}>
              <h3 id={missedId} className="text-small font-semibold text-muted-foreground">
                <T k={mode.missedHeading} />
              </h3>
              <ul className="flex flex-col gap-3">
                {missed.map(({ key, japanese, english }) => (
                  <li key={key} className="flex items-start gap-3 border-b border-border pb-3">
                    <CircleX aria-hidden="true" className="mt-1 size-5 shrink-0 text-destructive" />
                    <div className="flex min-w-0 flex-col gap-1">
                      <span lang="ja" className="font-serif text-body text-foreground">
                        {japanese}
                      </span>
                      {english === undefined ? null : (
                        <span lang="en" className="text-small text-muted-foreground">
                          {english}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="text-body text-muted-foreground">
              <T k="practice.nothingToRevisit" />
            </p>
          )}
        </>
      )}
      <div>
        <Button onClick={onAgain}>
          <T k="practice.goAgain" />
        </Button>
      </div>
    </PracticeCard>
  );
}
