import type { MinedSentenceTarget } from "@vjt/api-client";
import { useCallback, useEffect, useReducer, useRef } from "react";

import type { ScannerApi } from "../api/scannerApi.ts";
import type { Commands } from "../ipc/bridge.ts";
import type { WindowMeta } from "../ipc/types.ts";
import type { CaptureResult } from "../capture/types.ts";
import type { PickerExtension } from "./extension.ts";
import { idleSave, saveReducer, type SaveRequest, type SaveState } from "./saveState.ts";
import { sourceMemoryChange } from "./source.ts";

export interface SaveSentenceModel {
  state: SaveState;
  /** Save what is in the picker now. Waits for a Voice Clip that is still being cut. */
  submit(input: { text: string; source: string; targets: MinedSentenceTarget[] }): void;
  /** Answer a duplicate with Merge, with the choices made so far. */
  merge(): void;
  cancelDuplicate(): void;
  replace(slot: "snapshot" | "voiceClip", replace: boolean): void;
  /** The sentence, the Source or the Target Words changed: a question or error about the old ones is moot. */
  edited(): void;
}

interface SaveInputs {
  api: ScannerApi;
  commands: Commands;
  /** The capture and its pictures; `null` while the pictures are still coming. */
  result: CaptureResult | null;
  /** The window under the box, which the Source's memory is kept by. */
  window: WindowMeta | null;
  /** What the settings say is remembered, to work out what saving changes. */
  remembered: Readonly<Record<string, string>>;
  extension: PickerExtension | undefined;
}

/**
 * Saving the sentence of one capture: freezes what the Learner asked for, waits for a Voice
 * Clip that is still being cut, posts it, and afterwards updates the memory of Sources and tells
 * the extension. The screen keeps what the Learner entered whatever the answer is.
 */
export function useSaveSentence({ api, commands, result, window, remembered, extension }: SaveInputs): SaveSentenceModel {
  const [state, dispatch] = useReducer(saveReducer, idleSave);
  // The request that has been posted, so the effect below never posts one twice.
  const posted = useRef<SaveRequest | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (state.status !== "saving" || !result || posted.current === state.request) return;
    const { voice } = result;
    // The clip is cut a moment after the handles stop; a save that comes sooner waits for it.
    if (voice.status === "encoding") return;
    if (voice.status === "failed") {
      dispatch({ type: "abort" });
      return;
    }
    const request = state.request;
    posted.current = request;
    void api
      .saveSentence({
        text: request.text,
        source: request.source,
        targets: request.targets,
        snapshot: new Blob([result.snapshot.bytes as BlobPart], { type: result.snapshot.mime }),
        voiceClip:
          voice.status === "ready" ? new Blob([voice.clip.bytes as BlobPart], { type: voice.clip.mime }) : undefined,
        merge: request.merge,
        replaceSnapshot: request.replaceSnapshot,
        replaceVoiceClip: request.replaceVoiceClip,
      })
      .then((outcome) => {
        if (outcome.kind === "saved") {
          // These happen even if a newer capture has replaced this picker meanwhile: the
          // sentence is saved, and the Learner's Source choice stands.
          void rememberSource(commands, window, remembered, request.source);
          try {
            const after = extension?.afterSave?.({
              sentence: outcome.sentence,
              merged: outcome.merged,
              targets: request.targets,
            });
            void Promise.resolve(after).catch(() => undefined);
          } catch {
            // The extension's own failure is the extension's to show.
          }
        }
        if (mounted.current) dispatch({ type: "outcome", outcome });
      });
  }, [api, commands, extension, remembered, result, state, window]);

  const submit = useCallback(
    (input: { text: string; source: string; targets: MinedSentenceTarget[] }) =>
      dispatch({
        type: "request",
        request: {
          text: input.text.trim(),
          source: input.source.trim(),
          targets: input.targets,
          merge: false,
          replaceSnapshot: false,
          replaceVoiceClip: false,
        },
      }),
    [],
  );
  const merge = useCallback(() => dispatch({ type: "merge" }), []);
  const cancelDuplicate = useCallback(() => dispatch({ type: "cancelDuplicate" }), []);
  const replace = useCallback(
    (slot: "snapshot" | "voiceClip", value: boolean) => dispatch({ type: "replace", slot, replace: value }),
    [],
  );
  const edited = useCallback(() => dispatch({ type: "edited" }), []);

  return { state, submit, merge, cancelDuplicate, replace, edited };
}

/** Carries out what saving a sentence changes in the memory of Sources. A failure here is not the save's. */
async function rememberSource(
  commands: Commands,
  window: WindowMeta | null,
  remembered: Readonly<Record<string, string>>,
  source: string,
): Promise<void> {
  const change = sourceMemoryChange(window, remembered, source);
  try {
    if (change.kind === "remember") await commands.rememberSource(change.program, change.source);
    else if (change.kind === "forget") await commands.forgetSource(change.program);
  } catch {
    // The Source was saved with the sentence; only the default for next time is lost.
  }
}
