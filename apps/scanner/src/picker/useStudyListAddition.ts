// Adding a saved sentence's Target Words to the chosen Study List. It starts only after the
// Mined Sentence is saved and never touches that save: whatever happens here is shown, and
// nothing of it is an error of the save (ADR 0018).

import type { MinedSentenceTarget } from "@vjt/api-client";
import { useCallback, useState } from "react";

import type { ScannerApi } from "../api/scannerApi.ts";
import { IDLE_ADDITION, summarizeAddition, type Addition } from "./studyList.ts";

export interface StudyListAddition {
  state: Addition;
  /** Adds the words to the list. Never rejects: a failure becomes a state the picker shows. */
  run(listKey: string, listTitle: string, targets: readonly MinedSentenceTarget[]): Promise<void>;
}

export function useStudyListAddition(api: ScannerApi): StudyListAddition {
  const [state, setState] = useState<Addition>(IDLE_ADDITION);

  const run = useCallback(
    async (listKey: string, listTitle: string, targets: readonly MinedSentenceTarget[]) => {
      setState({ status: "adding", listTitle });
      const outcome = await api.addToStudyList(listKey, targets);
      setState({ status: "done", listTitle, ...summarizeAddition(targets, outcome) });
    },
    [api],
  );

  return { state, run };
}
