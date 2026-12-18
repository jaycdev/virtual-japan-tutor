// The save as a reducer: idle, under way, asking about a duplicate, failed, or saved. The
// picker's screen is drawn from it, so each state is a plain value the tests can reach.

import type { MinedSentence, MinedSentenceTarget } from "@vjt/api-client";

import type { SaveOutcome } from "../api/scannerApi.ts";

/** What the Learner asked to save: frozen when they pressed Save, so later edits do not leak in. */
export interface SaveRequest {
  text: string;
  source: string;
  targets: MinedSentenceTarget[];
  merge: boolean;
  replaceSnapshot: boolean;
  replaceVoiceClip: boolean;
}

/** Why a save did not go through, as `SaveOutcome` says it. */
export type SaveFailure = Exclude<SaveOutcome, { kind: "saved" } | { kind: "duplicate" }>;

export type SaveState =
  | { status: "idle" }
  /** Sent, or waiting for the Voice Clip to be cut before it is sent. */
  | { status: "saving"; request: SaveRequest }
  /** The server has this sentence already; the Learner chooses what to merge. */
  | {
      status: "duplicate";
      request: SaveRequest;
      existing: MinedSentence;
      replaceSnapshot: boolean;
      replaceVoiceClip: boolean;
    }
  | { status: "failed"; failure: SaveFailure }
  | { status: "saved"; sentence: MinedSentence; merged: boolean };

export const idleSave: SaveState = { status: "idle" };

export type SaveAction =
  | { type: "request"; request: SaveRequest }
  | { type: "outcome"; outcome: SaveOutcome }
  /** Give up on a save that was waiting for a Voice Clip that could not be made. */
  | { type: "abort" }
  | { type: "replace"; slot: "snapshot" | "voiceClip"; replace: boolean }
  | { type: "merge" }
  | { type: "cancelDuplicate" }
  /** The Learner changed the sentence, the Source or the Target Words. */
  | { type: "edited" };

export function saveReducer(state: SaveState, action: SaveAction): SaveState {
  switch (action.type) {
    case "request":
      if (state.status === "saving" || state.status === "saved") return state;
      return { status: "saving", request: action.request };
    case "outcome": {
      if (state.status !== "saving") return state;
      const outcome = action.outcome;
      if (outcome.kind === "saved") return { status: "saved", sentence: outcome.sentence, merged: outcome.merged };
      if (outcome.kind === "duplicate") {
        // A merge is the answer to a duplicate: a second "duplicate" would only loop the question.
        if (state.request.merge) {
          return {
            status: "failed",
            failure: { kind: "rejected", status: 409, code: "duplicate_mined_sentence", message: "duplicate" },
          };
        }
        return {
          status: "duplicate",
          request: state.request,
          existing: outcome.existing,
          replaceSnapshot: false,
          replaceVoiceClip: false,
        };
      }
      return { status: "failed", failure: outcome };
    }
    case "abort":
      return state.status === "saving" ? idleSave : state;
    case "replace":
      if (state.status !== "duplicate") return state;
      return action.slot === "snapshot"
        ? { ...state, replaceSnapshot: action.replace }
        : { ...state, replaceVoiceClip: action.replace };
    case "merge":
      if (state.status !== "duplicate") return state;
      return {
        status: "saving",
        request: {
          ...state.request,
          merge: true,
          replaceSnapshot: state.replaceSnapshot,
          replaceVoiceClip: state.replaceVoiceClip,
        },
      };
    case "cancelDuplicate":
      return state.status === "duplicate" ? idleSave : state;
    case "edited":
      return state.status === "duplicate" || state.status === "failed" ? idleSave : state;
  }
}
