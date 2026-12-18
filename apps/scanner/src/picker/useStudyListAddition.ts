// Adding saved sentences' Target Words to the chosen Study List. It starts only after the Mined
// Sentence is saved and never touches that save: whatever happens here is shown, and nothing of
// it is an error of the save (ADR 0018). It lives with the picker window, not with one capture's
// editor, so a call still running when the next capture arrives is not lost with the editor.

import type { MinedSentenceTarget } from "@vjt/api-client";
import { useCallback, useRef, useState } from "react";

import type { ScannerApi } from "../api/scannerApi.ts";
import { summarizeAddition, type AdditionEntry } from "./studyList.ts";

export interface StudyListAdditionModel {
  /** What is being or was added, for each saved sentence not yet forgotten. */
  entries: AdditionEntry[];
  /**
   * Adds the words to the list. Never rejects: a failure becomes a state the picker shows.
   * `sentence` is the saved sentence's text, to tell an earlier notice's sentence.
   */
  run(input: {
    captureId: number;
    sentence: string;
    listKey: string;
    listTitle: string;
    targets: readonly MinedSentenceTarget[];
  }): Promise<void>;
  /** Forgets an entry: the Learner has read it. */
  dismiss(id: number): void;
}

export function useStudyListAddition(
  api: ScannerApi,
  /** The server says the list is not one of the Learner's any more: it is `listKey`. */
  onInvalidList: (listKey: string) => void,
): StudyListAdditionModel {
  const [entries, setEntries] = useState<AdditionEntry[]>([]);
  const counter = useRef(0);

  const run = useCallback<StudyListAdditionModel["run"]>(
    async ({ captureId, sentence, listKey, listTitle, targets }) => {
      const id = ++counter.current;
      // What was added without a problem is only worth showing to its own capture, which is
      // the newest by now: older entries that need nothing are dropped.
      setEntries((now) => [
        ...now.filter((entry) => entry.state.status !== "done" || entry.state.problems.length > 0),
        { id, captureId, sentence, state: { status: "adding", listTitle } },
      ]);
      const outcome = await api.addToStudyList(listKey, targets);
      const summary = summarizeAddition(targets, outcome);
      setEntries((now) =>
        now.map((entry) => (entry.id === id ? { ...entry, state: { status: "done", listTitle, ...summary } } : entry)),
      );
      if (summary.failure === "invalidList") onInvalidList(listKey);
    },
    [api, onInvalidList],
  );

  const dismiss = useCallback((id: number) => setEntries((now) => now.filter((entry) => entry.id !== id)), []);

  return { entries, run, dismiss };
}
