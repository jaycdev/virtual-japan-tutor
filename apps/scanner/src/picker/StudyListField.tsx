// "Add to a MaruMori Study List" (GLOSSARY: Study List, ADR 0018): a checkbox and a chooser of
// the Learner's lists, below the Target Words. Nothing is shown for a Learner who has not
// connected MaruMori. When the lists cannot be read there is one quiet line and a retry, and
// saving goes on as usual.

import { useT } from "@vjt/core";
import { useId } from "react";

import { useBridge } from "../app/bridge.tsx";

import { T } from "../components/Text.tsx";
import { Button, Note } from "../components/ui.tsx";
import type { StudyListOption } from "./useStudyListOption.ts";
import type { StudyListsModel } from "./useStudyLists.ts";

export interface StudyListFieldProps {
  studyLists: StudyListsModel;
  option: StudyListOption;
  /** A save is under way: the choice is fixed. */
  disabled: boolean;
}

export function StudyListField({ studyLists, option, disabled }: StudyListFieldProps) {
  const { tp } = useT();
  const { commands } = useBridge();
  const checkboxId = useId();
  const selectId = useId();
  const { state, loading } = studyLists;

  if (state.status === "failed" || state.status === "keyUnreadable" || state.status === "refused") {
    // One quiet line, by what went wrong. A key that cannot be read or was refused is fixed in
    // Settings; anything else is worth another try.
    const line =
      state.status === "keyUnreadable"
        ? "scanner.pickerStudyListKeyUnreadable"
        : state.status === "refused"
          ? "scanner.pickerStudyListRefused"
          : "scanner.pickerStudyListFailed";
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="study-list-failed" data-reason={state.status}>
        <p role="status" className="text-small text-muted-foreground">
          <T k={line} />
        </p>
        {state.status !== "failed" ? (
          <Button variant="outline" onClick={() => void commands.openSettings()}>
            <T k="scanner.pickerOpenSettings" />
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => void studyLists.refresh()} disabled={loading}>
          <T k="scanner.pickerStudyListRetry" />
        </Button>
      </div>
    );
  }
  // Not asked yet, or no MaruMori key: nothing to offer.
  if (state.status !== "ready" || option.lists === null) return null;

  const refresh = (
    <Button variant="outline" onClick={() => void studyLists.refresh()} disabled={loading || disabled}>
      <T k="scanner.pickerStudyListRefresh" />
    </Button>
  );

  if (option.lists.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="study-list-none">
        <Note>
          <T k="scanner.pickerStudyListNone" />
        </Note>
        {refresh}
      </div>
    );
  }

  const { choice } = option;
  return (
    <div className="flex flex-col gap-2" data-testid="study-list">
      <label htmlFor={checkboxId} className="inline-flex min-h-11 items-center gap-2 text-body font-semibold">
        <input
          id={checkboxId}
          type="checkbox"
          className="size-5 accent-primary"
          checked={choice.enabled}
          disabled={disabled}
          onChange={(event) => option.setEnabled(event.target.checked)}
        />
        <T k="scanner.pickerStudyListLabel" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={selectId} className="sr-only">
          <T k="scanner.pickerStudyListChoose" />
        </label>
        <select
          id={selectId}
          className="min-h-11 min-w-0 max-w-full flex-1 rounded-md border border-input bg-card px-3 py-2 text-body text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          value={choice.listKey}
          disabled={disabled || !choice.enabled}
          onChange={(event) => option.setListKey(event.target.value)}
        >
          {choice.listKey === "" ? (
            <option value="" disabled>
              {/* An <option> holds only text, so the placeholder has no furigana. */}
              {tp("scanner.pickerStudyListPlaceholder")}
            </option>
          ) : null}
          {option.lists.map((list) => (
            // The title is the Learner's own: set as text, as typed.
            <option key={list.key} value={list.key}>
              {list.title}
            </option>
          ))}
        </select>
        {refresh}
      </div>
    </div>
  );
}
