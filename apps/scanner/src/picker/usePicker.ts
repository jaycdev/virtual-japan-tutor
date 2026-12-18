import { useCallback, useEffect, useMemo, useReducer, useState } from "react";

import { createScannerApi, type ScannerApi } from "../api/scannerApi.ts";
import { useBridge } from "../app/bridge.tsx";
import { toCaptureResult, type CapturedVoice, type CaptureResult, type VoiceClip } from "../capture/types.ts";
import { EVENTS } from "../ipc/bridge.ts";
import type { CaptureFailure, CaptureInfo, VoiceRange } from "../ipc/types.ts";
import { initialPickerState, pickerReducer, type PickerState, type VoiceChoice } from "./pickerState.ts";

/**
 * How long the handles must rest before the clip is cut. Dragging moves them many times a
 * second; only where they stop is worth encoding.
 */
const CLIP_DELAY_MS = 250;

/** The outcome of cutting the clip for one capture and range, tagged with which. */
type ClipOutcome = { key: string } & ({ status: "ready"; clip: VoiceClip } | { status: "failed"; message: string });

/** One capture's pictures: the bytes, and the object URLs the page shows them from. */
interface Pictures {
  id: number;
  boxPng: Uint8Array;
  snapshotWebp: Uint8Array;
  boxUrl: string;
  snapshotUrl: string;
}

export interface PickerModel {
  /** The Scanner's calls to the server, for the words, the Sources and the save. */
  api: ScannerApi;
  state: PickerState;
  /** The picture URLs for the capture shown; null while they load. */
  boxUrl: string | null;
  snapshotUrl: string | null;
  /** The capture as the seam value for the full picker; null until the pictures are in. */
  result: CaptureResult | null;
  /** The Voice Clip as chosen now, for the editor and the seam value. */
  voice: CapturedVoice;
  voiceChoice: VoiceChoice;
  selectVoiceRange(range: VoiceRange): void;
  setNoAudio(noAudio: boolean): void;
  edit(text: string): void;
  retry(): void;
}

/** Everything the picker window does: follows the last capture, reads its text, keeps the edits. */
export function usePicker(): PickerModel {
  const { bridge, commands } = useBridge();
  const api = useMemo(() => createScannerApi(bridge.invoke), [bridge]);
  const [state, dispatch] = useReducer(pickerReducer, initialPickerState);
  const [pictures, setPictures] = useState<Pictures | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [clipOutcome, setClipOutcome] = useState<ClipOutcome | null>(null);
  const captureId = state.capture?.id ?? null;
  const range = state.voice.noAudio ? null : state.voice.range;
  const startMs = range?.startMs ?? null;
  const endMs = range?.endMs ?? null;
  const clipKey = captureId !== null && startMs !== null && endMs !== null ? `${captureId}:${startMs}:${endMs}` : null;

  // Follow the last capture: the one already there, and each one that comes.
  useEffect(() => {
    let live = true;
    commands
      .getCaptureView()
      .then((view) => {
        if (live) dispatch({ type: "viewLoaded", capture: view.capture, failure: view.failure });
      })
      .catch(() => {
        if (live) dispatch({ type: "viewLoaded", capture: null, failure: null });
      });
    const stops = [
      bridge.listen<CaptureInfo>(EVENTS.captureReady, (capture) => {
        if (live) dispatch({ type: "captureReady", capture });
      }),
      bridge.listen<CaptureFailure>(EVENTS.captureFailed, (failure) => {
        if (live) dispatch({ type: "captureFailed", failure });
      }),
    ];
    return () => {
      live = false;
      for (const stop of stops) void stop.then((fn) => fn());
    };
  }, [bridge, commands]);

  // Fetch the pictures of the capture shown. The URLs live exactly as long as this effect.
  useEffect(() => {
    if (captureId === null) return;
    let live = true;
    const made: string[] = [];
    void (async () => {
      try {
        const [boxPng, snapshotWebp] = await Promise.all([
          commands.getCaptureImage(captureId, "box"),
          commands.getCaptureImage(captureId, "snapshot"),
        ]);
        if (!live) return;
        const boxUrl = URL.createObjectURL(new Blob([boxPng as BlobPart], { type: "image/png" }));
        made.push(boxUrl);
        const snapshotUrl = URL.createObjectURL(new Blob([snapshotWebp as BlobPart], { type: "image/webp" }));
        made.push(snapshotUrl);
        setPictures({ id: captureId, boxPng, snapshotWebp, boxUrl, snapshotUrl });
      } catch {
        // The capture was replaced while its pictures were being fetched; the newer one
        // has its own run of this effect.
      }
    })();
    return () => {
      live = false;
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, [commands, captureId]);

  // A picture of another capture is never shown or read against this one.
  const current = pictures && pictures.id === captureId ? pictures : null;

  // Read the text off the box picture, once per picture and again on request.
  useEffect(() => {
    if (!current) return;
    let live = true;
    const { id, boxPng } = current;
    void api.readText(boxPng).then((outcome) => {
      if (live) dispatch({ type: "readFinished", id, outcome });
    });
    return () => {
      live = false;
    };
  }, [api, current, attempt]);

  // Cut the Voice Clip once the handles have rested. A clip made for another range or capture
  // is never taken for this one (its key differs), so there is nothing to reset.
  useEffect(() => {
    if (captureId === null || startMs === null || endMs === null) return;
    let live = true;
    const key = `${captureId}:${startMs}:${endMs}`;
    const timer = setTimeout(() => {
      commands
        .encodeVoiceClip(captureId, startMs, endMs)
        .then((bytes) => {
          if (live) setClipOutcome({ key, status: "ready", clip: { bytes, mime: "audio/ogg", durationMs: endMs - startMs } });
        })
        .catch((error: unknown) => {
          if (live) setClipOutcome({ key, status: "failed", message: error instanceof Error ? error.message : String(error) });
        });
    }, CLIP_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [commands, captureId, startMs, endMs]);

  const voice = useMemo<CapturedVoice>(() => {
    if (clipKey === null) return { status: "none" };
    if (clipOutcome?.key !== clipKey) return { status: "encoding" };
    return clipOutcome.status === "ready" ? { status: "ready", clip: clipOutcome.clip } : { status: "failed", message: clipOutcome.message };
  }, [clipKey, clipOutcome]);

  const result = useMemo(() => {
    if (!state.capture || !current) return null;
    const outcome = state.ocr.status === "done" ? state.ocr.outcome : null;
    return toCaptureResult({
      info: state.capture,
      boxPng: current.boxPng,
      snapshotWebp: current.snapshotWebp,
      sentence: state.text,
      ocrText: outcome?.kind === "text" ? outcome.text : null,
      voice,
    });
  }, [state.capture, state.ocr, state.text, current, voice]);

  const edit = useCallback((text: string) => dispatch({ type: "edit", text }), []);
  const selectVoiceRange = useCallback((next: VoiceRange) => dispatch({ type: "voiceRange", range: next }), []);
  const setNoAudio = useCallback((noAudio: boolean) => dispatch({ type: "voiceNoAudio", noAudio }), []);
  const retry = useCallback(() => {
    if (captureId !== null) dispatch({ type: "readStarted", id: captureId });
    setAttempt((n) => n + 1);
  }, [captureId]);

  return {
    api,
    state,
    boxUrl: current?.boxUrl ?? null,
    snapshotUrl: current?.snapshotUrl ?? null,
    result,
    voice,
    voiceChoice: state.voice,
    selectVoiceRange,
    setNoAudio,
    edit,
    retry,
  };
}
