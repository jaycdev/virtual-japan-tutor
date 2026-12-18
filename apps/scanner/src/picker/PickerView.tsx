import { useT } from "@vjt/core";
import { useCallback } from "react";

import { useBridge } from "../app/bridge.tsx";
import { useSettingsView } from "../app/settingsView.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Notice } from "../components/ui.tsx";
import { displayHotkey } from "../settings/validate.ts";
import { CaptureEditor } from "./CaptureEditor.tsx";
import type { PickerExtension } from "./extension.ts";
import { usePicker } from "./usePicker.ts";
import { useStudyListAddition } from "./useStudyListAddition.ts";
import { useStudyLists } from "./useStudyLists.ts";

export interface PickerViewProps {
  /** What a later step adds to saving, drawn and told when the sentence is saved. See `PickerExtension`. */
  extension?: PickerExtension;
}

/** The picker window: follows the last capture and lets the Learner mine it. */
export function PickerView({ extension }: PickerViewProps) {
  const { t } = useT();
  const settings = useSettingsView();
  const picker = usePicker();
  // Kept here, not in the editor, so the Study Lists are fetched once for the Scanner's session.
  const studyLists = useStudyLists(picker.api);
  // So are the words being added: a new capture replaces the editor, not a call still running.
  const { commands } = useBridge();
  const { refresh: refreshStudyLists } = studyLists;
  const forgetListIfGone = useCallback(
    (listKey: string) => {
      // The list is not the Learner's any more (deleted meanwhile): look again, and do not
      // start the next capture on it.
      void refreshStudyLists().then((next) => {
        if (next?.status === "ready" && !next.lists.some((list) => list.key === listKey)) {
          void commands.rememberStudyList(false, "").catch(() => undefined);
        }
      });
    },
    [refreshStudyLists, commands],
  );
  const additions = useStudyListAddition(picker.api, forgetListIfGone);
  const { state } = picker;

  const selectHotkey = displayHotkey(settings.status === "ready" ? settings.view.settings.hotkeys.selectBox : "Ctrl+Alt+S");

  if (!state.loaded) return <main className="p-6" aria-busy="true" />;

  if (!state.capture) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="text-title font-semibold">
          <T k="scanner.pickerTitle" />
        </h1>
        <Notice role="status">
          {state.failure ? (
            <FailureText code={state.failure.code} detail={state.failure.detail} hotkey={selectHotkey} />
          ) : (
            <TableText segments={t("scanner.pickerEmpty", { hotkey: selectHotkey })} />
          )}
        </Notice>
      </main>
    );
  }

  // A new capture is a new editor, so nothing picked for the last one carries over.
  return <CaptureEditor
      key={state.capture.id}
      picker={picker}
      capture={state.capture}
      studyLists={studyLists}
      additions={additions}
      extension={extension}
    />;
}

function FailureText({ code, detail, hotkey }: { code: "noLastBox" | "captureFailed"; detail: string; hotkey: string }) {
  const { t } = useT();
  if (code === "noLastBox") return <TableText segments={t("scanner.pickerNoLastBox", { hotkey })} />;
  return (
    <span className="flex flex-col gap-1">
      <T k="scanner.pickerCaptureFailed" />
      {detail ? (
        <span className="text-muted-foreground">
          <TableText segments={t("scanner.pickerDetail", { detail })} />
        </span>
      ) : null}
    </span>
  );
}
