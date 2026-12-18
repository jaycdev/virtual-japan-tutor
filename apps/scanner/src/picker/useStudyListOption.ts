// The Learner's choice in "Add to a MaruMori Study List" for one capture: it starts as the
// Scanner remembers it (in its settings file), follows what the Learner does, and is remembered
// again on every change so the next capture starts the same way.

import type { MaruMoriStudyList } from "@vjt/api-client";
import { useCallback, useState } from "react";

import type { Commands } from "../ipc/bridge.ts";
import type { StudyListChoice } from "../ipc/types.ts";
import { effectiveChoice, selectedList, UNCHECKED, withEnabled, type OptionState } from "./studyList.ts";
import type { StudyListsState } from "./useStudyLists.ts";

export interface StudyListOption {
  /** The lists to choose from; `null` while the option is not shown (no lists known, or none yet). */
  lists: MaruMoriStudyList[] | null;
  /** The choice as shown: unticked with no list when the remembered list is gone. */
  choice: OptionState;
  /** The list the Target Words will go to after saving; `null` when the box is not ticked. */
  selected: MaruMoriStudyList | null;
  setEnabled(enabled: boolean): void;
  setListKey(listKey: string): void;
}

export function useStudyListOption(
  state: StudyListsState,
  remembered: StudyListChoice,
  commands: Commands,
): StudyListOption {
  // `null` until the Learner touches the option: it then follows what is remembered.
  const [edit, setEdit] = useState<OptionState | null>(null);
  const lists = state.status === "ready" ? state.lists : null;
  const choice = lists ? effectiveChoice(edit ?? remembered, lists) : UNCHECKED;

  const change = useCallback(
    (next: OptionState) => {
      setEdit(next);
      // A failure only loses the default for next time.
      void commands.rememberStudyList(next.enabled, next.listKey).catch(() => undefined);
    },
    [commands],
  );
  const setEnabled = useCallback(
    (enabled: boolean) => {
      if (lists) change(withEnabled(choice, enabled, lists));
    },
    [change, choice, lists],
  );
  const setListKey = useCallback(
    (listKey: string) => {
      if (lists) change(effectiveChoice({ enabled: choice.enabled, listKey }, lists));
    },
    [change, choice.enabled, lists],
  );

  return { lists, choice, selected: lists ? selectedList(choice, lists) : null, setEnabled, setListKey };
}
