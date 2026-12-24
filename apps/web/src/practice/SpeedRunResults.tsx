// The end of a Speed-Run: score, time, longest streak and the missed Verb Pairs.
// Time and streak are worked out on this device and not saved.
import { fillScene, formatRunTime, longestStreak, type PracticeView } from "@vjt/core";
import { CircleX } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";
import { PracticeCard, PromptText } from "./shared.tsx";

export function SpeedRunResults({ practice, onAgain }: { practice: PracticeView; onAgain: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const missed = practice.exercises.filter((ex) => !ex.feedback?.correct);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <PracticeCard>
      <h2 ref={headingRef} tabIndex={-1} className="text-title font-semibold text-foreground outline-none">
        <T k="practice.speedRunComplete" />
      </h2>
      <ul className="flex flex-col gap-1 text-body text-muted-foreground">
        <li>
          <T
            k="practice.speedRunScore"
            params={{ correct: practice.results?.correct ?? 0, total: practice.results?.total ?? 0 }}
          />
        </li>
        {practice.elapsedMs === null ? null : (
          <li>
            <T k="practice.speedRunTime" params={{ time: formatRunTime(practice.elapsedMs) }} />
          </li>
        )}
        <li>
          <T k="practice.speedRunStreak" params={{ count: longestStreak(practice.exercises) }} />
        </li>
      </ul>
      {missed.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="speed-run-missed">
          <h3 id="speed-run-missed" className="text-small font-semibold text-muted-foreground">
            <T k="practice.speedRunMissed" />
          </h3>
          <ul className="flex flex-col gap-3">
            {missed.map((exercise) => {
              const { answerText, partnerText } = exercise.feedback ?? {};
              return (
                <li key={exercise.id} className="flex items-start gap-3 border-b border-border pb-3">
                  <CircleX aria-hidden="true" className="mt-1 size-5 shrink-0 text-destructive" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span lang="ja" className="font-serif text-body text-foreground">
                      {answerText === undefined ? (
                        <PromptText text={exercise.prompt} />
                      ) : (
                        fillScene(exercise.prompt, answerText)
                      )}
                    </span>
                    {answerText === undefined || partnerText === undefined ? null : (
                      <span className="text-small text-muted-foreground">
                        <T k="practice.bothForms" params={{ answer: answerText, partner: partnerText }} />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="text-body text-muted-foreground">
          <T k="practice.nothingToRevisit" />
        </p>
      )}
      <div>
        <Button onClick={onAgain}>
          <T k="practice.goAgain" />
        </Button>
      </div>
    </PracticeCard>
  );
}
