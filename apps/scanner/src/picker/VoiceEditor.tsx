// The Voice Clip's editor: the waveform of the sound before the capture, the stretch of voice
// that was found shaded on it, two handles to move its ends, a play button, and "No audio".
// Everything it shows comes in as props; the picker owns the choice and cuts the clip.

import { useT } from "@vjt/core";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

import {
  MAX_CLIP_MS,
  MIN_CLIP_MS,
  formatSeconds,
  keyboardTarget,
  moveHandle,
  msAtPointer,
  peakPath,
  percentOf,
  secondsBefore,
  type Handle,
} from "../audio/voiceRange.ts";
import type { CapturedVoice } from "../capture/types.ts";
import { T } from "../components/Text.tsx";
import { Button, Note, Notice } from "../components/ui.tsx";
import type { AudioInfo, VoiceRange } from "../ipc/types.ts";
import type { VoiceChoice } from "./pickerState.ts";

export interface VoiceEditorProps {
  audio: AudioInfo;
  choice: VoiceChoice;
  voice: CapturedVoice;
  onRange(range: VoiceRange): void;
  onNoAudio(noAudio: boolean): void;
}

/** The drawing is this tall, and as wide as there are peaks; it is stretched to fit. */
const DRAWING_HEIGHT = 100;

export function VoiceEditor({ audio, choice, voice, onRange, onNoAudio }: VoiceEditorProps) {
  const hasSound = audio.durationMs >= MIN_CLIP_MS && audio.peaks.length > 0;
  return (
    <section aria-labelledby="picker-voice-heading" className="flex flex-col gap-2" data-testid="voice-editor">
      <h2 id="picker-voice-heading" className="text-title-sm font-semibold">
        <T k="scanner.pickerVoiceHeading" />
      </h2>
      {hasSound ? (
        <SoundEditor audio={audio} choice={choice} voice={voice} onRange={onRange} onNoAudio={onNoAudio} />
      ) : (
        <Notice role="status" data-testid="no-sound">
          <NoSoundText status={audio.status} />
        </Notice>
      )}
    </section>
  );
}

function NoSoundText({ status }: { status: AudioInfo["status"] }) {
  switch (status) {
    case "paused":
      return <T k="scanner.pickerAudioPaused" />;
    case "noDevice":
      return <T k="scanner.pickerAudioNoDevice" />;
    case "recording":
      return <T k="scanner.pickerAudioEmpty" />;
  }
}

function SoundEditor({ audio, choice, voice, onRange, onNoAudio }: VoiceEditorProps) {
  const { tp } = useT();
  const trackRef = useRef<HTMLDivElement>(null);
  const { durationMs } = audio;
  const range = choice.range;
  const path = useMemo(() => peakPath(audio.peaks, DRAWING_HEIGHT), [audio.peaks]);
  const viewBox = `0 0 ${audio.peaks.length} ${DRAWING_HEIGHT}`;
  const active = range !== null && !choice.noAudio;
  const start = range ? percentOf(range.startMs, durationMs) : 0;
  const end = range ? percentOf(range.endMs, durationMs) : 0;

  return (
    <>
      <Note>
        <T k="scanner.pickerVoiceHint" />
      </Note>
      {audio.selection === null ? (
        <Notice role="status" data-testid="no-voice">
          <T k="scanner.pickerNoVoiceFound" params={{ seconds: Math.round(durationMs / 1000) }} />
        </Notice>
      ) : null}

      <div ref={trackRef} className="relative h-24 select-none rounded-md border border-border bg-card">
        <svg
          role="img"
          aria-label={tp("scanner.pickerWaveformLabel")}
          viewBox={viewBox}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full text-muted-foreground"
        >
          <path d={path} stroke="currentColor" strokeWidth="0.8" fill="none" />
        </svg>
        {range ? (
          <>
            <div
              aria-hidden="true"
              data-testid="selection"
              className={`absolute inset-y-0 bg-primary/15 ${active ? "" : "opacity-40"}`}
              style={{ left: `${start}%`, width: `${end - start}%` }}
            />
            <svg
              aria-hidden="true"
              viewBox={viewBox}
              preserveAspectRatio="none"
              className={`absolute inset-0 size-full text-primary ${active ? "" : "opacity-40"}`}
              style={{ clipPath: `inset(0 ${100 - end}% 0 ${start}%)` }}
            >
              <path d={path} stroke="currentColor" strokeWidth="0.8" fill="none" />
            </svg>
            <RangeHandle
              handle="start"
              range={range}
              durationMs={durationMs}
              dim={!active}
              trackRef={trackRef}
              onRange={onRange}
            />
            <RangeHandle
              handle="end"
              range={range}
              durationMs={durationMs}
              dim={!active}
              trackRef={trackRef}
              onRange={onRange}
            />
          </>
        ) : null}
      </div>
      <div className="flex justify-between text-small text-muted-foreground">
        <span>
          <T k="scanner.pickerWaveformStart" params={{ seconds: formatSeconds(durationMs) }} />
        </span>
        <span>
          <T k="scanner.pickerWaveformEnd" />
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <PlayButton voice={voice} />
        <label className="inline-flex min-h-11 items-center gap-2 text-body">
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={choice.noAudio}
            onChange={(event) => onNoAudio(event.target.checked)}
          />
          <T k="scanner.pickerNoAudio" />
        </label>
        {range && active ? (
          <output className="text-small text-muted-foreground" data-testid="clip-length">
            <T k="scanner.pickerClipLength" params={{ seconds: formatSeconds(range.endMs - range.startMs) }} />
          </output>
        ) : (
          <Note>
            <T k="scanner.pickerNoAudioHint" />
          </Note>
        )}
      </div>
      <div role="status" className="text-small text-muted-foreground" data-testid="clip-status">
        <ClipStatus voice={voice} />
      </div>
    </>
  );
}

function ClipStatus({ voice }: { voice: CapturedVoice }) {
  switch (voice.status) {
    case "encoding":
      return <T k="scanner.pickerClipEncoding" />;
    case "failed":
      return (
        <span className="text-destructive">
          <T k="scanner.pickerClipFailed" params={{ message: voice.message }} />
        </span>
      );
    default:
      return null;
  }
}

function PlayButton({ voice }: { voice: CapturedVoice }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const urlRef = useRef<string | null>(null);
  const [playing, setPlaying] = useState(false);

  const release = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  };

  // A different clip, or none, ends the playing of the old one; leaving frees the sound.
  useEffect(() => {
    const element = audioRef.current;
    return () => {
      element?.pause();
    };
  }, [voice]);
  useEffect(() => release, []);

  async function toggle() {
    const element = audioRef.current;
    if (!element) return;
    if (playing) {
      element.pause();
      return;
    }
    if (voice.status !== "ready") return;
    release();
    urlRef.current = URL.createObjectURL(new Blob([voice.clip.bytes as BlobPart], { type: voice.clip.mime }));
    element.src = urlRef.current;
    try {
      await element.play();
    } catch {
      setPlaying(false);
    }
  }

  return (
    <>
      <Button variant="outline" disabled={voice.status !== "ready"} onClick={() => void toggle()}>
        {playing ? <T k="scanner.pickerStop" /> : <T k="scanner.pickerPlay" />}
      </Button>
      <audio
        ref={audioRef}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        className="hidden"
      />
    </>
  );
}

interface RangeHandleProps {
  handle: Handle;
  range: VoiceRange;
  durationMs: number;
  /** Shown faintly while "No audio" is on; moving it still turns audio on. */
  dim: boolean;
  trackRef: RefObject<HTMLDivElement | null>;
  onRange(range: VoiceRange): void;
}

/** One end of the range: draggable, and a slider for the keyboard and assistive technology. */
function RangeHandle({ handle, range, durationMs, dim, trackRef, onRange }: RangeHandleProps) {
  const { tp } = useT();
  const dragging = useRef(false);
  const ms = handle === "start" ? range.startMs : range.endMs;
  const min = handle === "start" ? Math.max(0, range.endMs - MAX_CLIP_MS) : range.startMs + MIN_CLIP_MS;
  const max = handle === "start" ? range.endMs - MIN_CLIP_MS : Math.min(durationMs, range.startMs + MAX_CLIP_MS);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = keyboardTarget(event.key, event.shiftKey, handle, range, durationMs);
    if (target === null) return;
    event.preventDefault();
    onRange(moveHandle(range, handle, target, durationMs));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    dragging.current = true;
    // jsdom has no pointer capture; a real webview keeps the drag when the pointer leaves.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    event.currentTarget.focus();
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (!dragging.current || !track) return;
    const box = track.getBoundingClientRect();
    onRange(moveHandle(range, handle, msAtPointer(event.clientX, box.left, box.width, durationMs), durationMs));
  }

  const stop = () => {
    dragging.current = false;
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={tp(handle === "start" ? "scanner.pickerClipStart" : "scanner.pickerClipEnd")}
      aria-orientation="horizontal"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={ms}
      aria-valuetext={tp("scanner.pickerWaveformStart", { seconds: secondsBefore(ms, durationMs) })}
      data-testid={`handle-${handle}`}
      className={`group absolute inset-y-0 -ml-3 flex w-6 cursor-ew-resize touch-none justify-center outline-none ${dim ? "opacity-50" : ""}`}
      style={{ left: `${percentOf(ms, durationMs)}%` }}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
    >
      <span className="h-full w-1 rounded-sm bg-primary group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background" />
    </div>
  );
}
