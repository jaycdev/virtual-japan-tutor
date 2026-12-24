// One Listening Dictation sentence: its audio, the text with a word blanked and
// a text box (TypedCard.tsx holds the typing keys). Added here:
//
//   Alt+R     play again
//   Alt+S     play slower
//
// The buttons leave focus in the text box. The card stays mounted from one
// sentence to the next, so the next clip can be fetched ahead.
import type { ApiClient } from "@vjt/api-client";
import {
  dictationVerdictLine,
  fillScene,
  useDictationAudio,
  type AnswerFeedback,
  type DictationView,
  type ExerciseView,
  type PracticeView,
  type ReadAloudPlayer,
} from "@vjt/core";
import { CircleAlert, CircleCheck, CircleX, Volume2 } from "lucide-react";
import { useEffect, useId, type MouseEvent } from "react";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";
import { cn } from "@/lib/utils";
import { createHtmlAudioPlayer } from "../reader/audioPlayer.ts";
import { PromptText } from "./shared.tsx";
import { TypedCard, type TypedActions } from "./TypedCard.tsx";

/** Keeps a click from taking focus out of the text box. */
const keepFocus = (event: MouseEvent) => event.preventDefault();

export function DictationCard({
  client,
  practice,
  current,
  dictation,
  createPlayer = createHtmlAudioPlayer,
  ...actions
}: TypedActions & {
  onSkip: () => void;
  client: ApiClient;
  practice: PracticeView;
  current: ExerciseView;
  dictation: DictationView;
  createPlayer?: () => ReadAloudPlayer;
}) {
  const promptId = useId();
  const next = practice.exercises[practice.exercises.findIndex((ex) => ex.id === current.id) + 1]?.dictation ?? null;
  const audio = useDictationAudio({ client, current: dictation, next, createPlayer });
  const { play, playSlowly, stop } = audio;

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stop();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [stop]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      // By key position: Option on a Mac changes the character typed.
      const run = event.code === "KeyR" ? play : event.code === "KeyS" ? playSlowly : null;
      if (run === null) return;
      event.preventDefault();
      if (!event.repeat) run();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [play, playSlowly]);

  return (
    <TypedCard
      {...actions}
      practice={practice}
      current={current}
      retry={dictation.retry}
      describedBy={promptId}
      prompt={
        <>
          <p className="text-small text-muted-foreground">
            <T k="exercise.dictation" />
          </p>
          <p id={promptId} lang="ja" className="font-serif text-display text-foreground">
            <PromptText text={current.prompt} />
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" aria-keyshortcuts="Alt+R" onMouseDown={keepFocus} onClick={play}>
              <Volume2 aria-hidden="true" />
              <T k="practice.playAgain" />
            </Button>
            <Button variant="outline" aria-keyshortcuts="Alt+S" onMouseDown={keepFocus} onClick={playSlowly}>
              <T k="practice.playSlower" />
            </Button>
          </div>
          <p className="text-caption text-muted-foreground">
            <T k="practice.replayKeys" />
          </p>
          {/* Always mounted, so a screen reader announces a failed clip. */}
          <p aria-live="polite" className="text-small text-foreground empty:hidden">
            {audio.problem ?? (audio.loading ? <T k="practice.audioLoading" /> : null)}
          </p>
        </>
      }
      verdict={current.feedback ? <Verdict prompt={current.prompt} feedback={current.feedback} /> : null}
    />
  );
}

/** The verdict, the full sentence and its translation. */
function Verdict({ prompt, feedback }: { prompt: string; feedback: AnswerFeedback }) {
  const { correct, skipped, answerText, translation } = feedback;
  const Icon = skipped ? CircleAlert : correct ? CircleCheck : CircleX;
  const tone = skipped ? "text-foreground" : correct ? "text-success" : "text-destructive";

  return (
    <>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", tone)} />
      <div className="flex min-w-0 flex-col gap-2">
        <span className={cn("text-body font-semibold", tone)}>
          <T {...dictationVerdictLine(feedback)} />
        </span>
        {answerText === undefined ? null : (
          <span lang="ja" className="font-serif text-body text-foreground">
            {fillScene(prompt, answerText)}
          </span>
        )}
        {translation === undefined ? null : (
          <span lang="en" className="text-small text-muted-foreground">
            {translation}
          </span>
        )}
      </div>
    </>
  );
}
