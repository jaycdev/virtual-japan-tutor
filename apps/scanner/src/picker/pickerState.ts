// The picker's state as a reducer, so every state it can be in is a plain value the tests can
// reach: nothing captured, a capture being read, the text read, or one of the ways reading
// can fail. The text box is the Learner's: reading never overwrites what they typed.

import type { OcrOutcome } from "../api/scannerApi.ts";
import { defaultRange } from "../audio/voiceRange.ts";
import type { CaptureFailure, CaptureInfo, VoiceRange } from "../ipc/types.ts";

export type OcrState =
  | { status: "reading" }
  | { status: "done"; outcome: OcrOutcome };

/** What the Learner has chosen for the Voice Clip. */
export interface VoiceChoice {
  /** Save without a Voice Clip. On at first when no voice was found. */
  noAudio: boolean;
  /** The range on the waveform; `null` when there is nothing to pick from. */
  range: VoiceRange | null;
}

/** The choice a new capture starts with: the voice that was found, or no audio. */
export function initialVoice(capture: CaptureInfo): VoiceChoice {
  const found = capture.audio.selection;
  return { noAudio: found === null, range: found };
}

export interface PickerState {
  /** False until the first answer from Rust. */
  loaded: boolean;
  capture: CaptureInfo | null;
  failure: CaptureFailure | null;
  ocr: OcrState;
  /** The text box's content. */
  text: string;
  /** Whether the Learner has typed in the box for this capture. */
  edited: boolean;
  voice: VoiceChoice;
}

export const initialPickerState: PickerState = {
  loaded: false,
  capture: null,
  failure: null,
  ocr: { status: "reading" },
  text: "",
  edited: false,
  voice: { noAudio: true, range: null },
};

export type PickerAction =
  | { type: "viewLoaded"; capture: CaptureInfo | null; failure: CaptureFailure | null }
  | { type: "captureReady"; capture: CaptureInfo }
  | { type: "captureFailed"; failure: CaptureFailure }
  | { type: "readStarted"; id: number }
  | { type: "readFinished"; id: number; outcome: OcrOutcome }
  | { type: "edit"; text: string }
  | { type: "voiceRange"; range: VoiceRange }
  | { type: "voiceNoAudio"; noAudio: boolean };

/** The text a finished read puts in the box. */
export function textOf(outcome: OcrOutcome): string {
  return outcome.kind === "text" ? outcome.text : "";
}

function withCapture(state: PickerState, capture: CaptureInfo): PickerState {
  if (state.capture?.id === capture.id) return { ...state, loaded: true, failure: null };
  return {
    loaded: true,
    capture,
    failure: null,
    ocr: { status: "reading" },
    text: "",
    edited: false,
    voice: initialVoice(capture),
  };
}

export function pickerReducer(state: PickerState, action: PickerAction): PickerState {
  switch (action.type) {
    case "viewLoaded":
      if (action.capture) return withCapture(state, action.capture);
      return { ...initialPickerState, loaded: true, failure: action.failure };
    case "captureReady":
      return withCapture(state, action.capture);
    case "captureFailed":
      return { ...initialPickerState, loaded: true, failure: action.failure };
    case "readStarted":
      if (state.capture?.id !== action.id) return state;
      return { ...state, ocr: { status: "reading" } };
    case "readFinished": {
      // A read that finishes after a newer capture arrived is for a picture no longer shown.
      if (state.capture?.id !== action.id) return state;
      return {
        ...state,
        ocr: { status: "done", outcome: action.outcome },
        text: state.edited ? state.text : textOf(action.outcome),
      };
    }
    case "edit":
      return { ...state, text: action.text, edited: true };
    case "voiceRange":
      // Dragging a handle means the Learner wants a clip.
      return { ...state, voice: { noAudio: false, range: action.range } };
    case "voiceNoAudio": {
      if (action.noAudio || !state.capture) return { ...state, voice: { ...state.voice, noAudio: action.noAudio } };
      // Wanting audio again with no range yet (nothing was found): start from the last seconds.
      const range = state.voice.range ?? defaultRange(state.capture.audio.durationMs);
      return { ...state, voice: range ? { noAudio: false, range } : state.voice };
    }
  }
}

/** What the picker tells the Learner about the reading, as a string-table key and its use. */
export type ReadingNotice =
  | { kind: "none" }
  | { kind: "reading" }
  | { kind: "text" }
  | { kind: "empty" }
  | { kind: "notAssigned" }
  | { kind: "failed"; message: string }
  | { kind: "needsSetup" }
  | { kind: "tokenUnreadable"; message: string }
  | { kind: "unauthorized" }
  | { kind: "unreachable" };

export function readingNotice(ocr: OcrState): ReadingNotice {
  if (ocr.status === "reading") return { kind: "reading" };
  const outcome = ocr.outcome;
  switch (outcome.kind) {
    case "text":
      return { kind: "text" };
    case "empty":
      return { kind: "empty" };
    case "notAssigned":
      return { kind: "notAssigned" };
    case "failed":
      return { kind: "failed", message: outcome.message };
    case "notConfigured":
    case "noToken":
      return { kind: "needsSetup" };
    case "tokenUnreadable":
      return { kind: "tokenUnreadable", message: outcome.message };
    case "unauthorized":
    case "forbidden":
      return { kind: "unauthorized" };
    case "unreachable":
      return { kind: "unreachable" };
  }
}
