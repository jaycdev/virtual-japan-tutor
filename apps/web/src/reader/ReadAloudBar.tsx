import { nextReadAloudSpeed, useT, type ReadAloudView } from "@vjt/core";
import { Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";

import { Button } from "@/components/ui/button";
import { T } from "@/components/Text.tsx";

/**
 * The Read Aloud bar (GLOSSARY.md, issue #143): a slim strip that sticks to the
 * bottom of the viewport while the Story is on screen. Play/pause reads the
 * whole Story from the top (the title, then each sentence); ‹ › move playback a
 * sentence; ↺ repeats the current one; the speed toggle cycles 0.75× / 1× / 1.25×. A failed clip stops
 * playback and says so here, with a Retry. With no speech provider assigned the
 * bar is not drawn at all.
 */
export function ReadAloudBar({ readAloud }: { readAloud: ReadAloudView }) {
  const { tp } = useT();
  if (!readAloud.available) return null;
  const { state } = readAloud;
  if (state.status === "unavailable") return null;

  const { busy, toggle } = readAloud;

  return (
    <section
      aria-label={tp("readAloud.title")}
      data-testid="read-aloud-bar"
      // Sticks to the bottom of the viewport inside the reader column, so it never
      // covers the side navigation, and sits in the flow once the Story ends.
      className="sticky bottom-0 z-10 flex flex-col gap-2 border-t border-border bg-card py-2"
    >
      <div className="flex items-center gap-1">
        <Button variant="ghost" size="icon" aria-label={tp("readAloud.prevSentence")} onClick={readAloud.prev}>
          <SkipBack aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={tp("readAloud.replaySentence")}
          onClick={readAloud.repeat}
          disabled={!readAloud.canRepeat}
        >
          <RotateCcw aria-hidden="true" />
        </Button>
        <Button
          variant="default"
          size="icon"
          aria-label={tp(busy ? "readAloud.pause" : "readAloud.play")}
          onClick={toggle}
        >
          {state.status === "loading" ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : busy ? (
            <Pause aria-hidden="true" />
          ) : (
            <Play aria-hidden="true" />
          )}
        </Button>
        <Button variant="ghost" size="icon" aria-label={tp("readAloud.nextSentence")} onClick={readAloud.next}>
          <SkipForward aria-hidden="true" />
        </Button>
        <span className="ml-2 flex-1 text-small text-muted-foreground" role="status">
          {state.status === "loading" ? <T k="readAloud.loading" /> : null}
        </span>
        <Button
          variant="ghost"
          aria-label={tp("readAloud.speed", { speed: readAloud.speed })}
          onClick={() => readAloud.setSpeed(nextReadAloudSpeed(readAloud.speed))}
        >
          {tp("readAloud.speedLabel", { speed: readAloud.speed })}
        </Button>
      </div>
      {state.status === "error" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-small text-destructive">
          <span className="flex-1">{state.message}</span>
          <Button variant="outline" onClick={readAloud.retry}>
            <T k="common.retry" />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
