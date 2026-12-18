import { useT } from "@vjt/core";
import type { ReactNode } from "react";

import { useBridge } from "../app/bridge.tsx";
import { useSettingsView } from "../app/settingsView.tsx";
import type { CaptureResult } from "../capture/types.ts";
import { T, TableText } from "../components/Text.tsx";
import { Button, Note, Notice, TextArea } from "../components/ui.tsx";
import { displayHotkey } from "../settings/validate.ts";
import { readingNotice } from "./pickerState.ts";
import { usePicker } from "./usePicker.ts";
import { VoiceEditor } from "./VoiceEditor.tsx";

export interface PickerViewProps {
  /**
   * The slot for the full picker: what goes under the text once the capture and its pictures
   * are in (translation, Word choices, saving). The basic picker passes nothing.
   */
  renderActions?: (result: CaptureResult) => ReactNode;
}

export function PickerView({ renderActions }: PickerViewProps) {
  const { t, tp } = useT();
  const { commands } = useBridge();
  const settings = useSettingsView();
  const picker = usePicker();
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

  const { capture } = state;
  const notice = readingNotice(state.ocr);
  const windowTitle = capture.window?.title.trim() ? capture.window.title : null;
  const canRetry = state.ocr.status === "done" && notice.kind !== "text";

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <h1 className="text-title font-semibold">
        <T k="scanner.pickerTitle" />
      </h1>

      <section aria-label={tp("scanner.pickerWindow")} className="flex flex-col gap-1">
        {capture.window ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-small">
            <dt className="font-semibold text-muted-foreground">
              <T k="scanner.pickerWindow" />
            </dt>
            <dd className="min-w-0 break-words" data-testid="window-title">
              {windowTitle ?? <T k="scanner.pickerUntitled" />}
            </dd>
            <dt className="font-semibold text-muted-foreground">
              <T k="scanner.pickerProgram" />
            </dt>
            <dd className="min-w-0 break-words" data-testid="window-process">
              {capture.window.process}
            </dd>
          </dl>
        ) : (
          <Note>
            <T k="scanner.pickerNoWindow" />
          </Note>
        )}
      </section>

      {capture.snapshotSource === "box" ? (
        <Notice tone="warning" role="status" data-testid="snapshot-fallback">
          <T k="scanner.pickerSnapshotFallback" />
        </Notice>
      ) : null}

      <figure className="flex flex-col gap-1">
        {picker.snapshotUrl ? (
          <img
            src={picker.snapshotUrl}
            alt={tp("scanner.pickerSnapshotAlt", { window: windowTitle ?? "" })}
            className="max-h-72 w-full rounded-md border border-border bg-card object-contain"
          />
        ) : (
          <div className="h-40 rounded-md border border-border bg-muted" aria-hidden="true" />
        )}
        <figcaption className="text-small text-muted-foreground">
          <T k="scanner.pickerSnapshotLabel" />
        </figcaption>
      </figure>

      {picker.boxUrl ? (
        <img
          src={picker.boxUrl}
          alt={tp("scanner.pickerBoxAlt")}
          className="max-h-32 self-start rounded-md border border-border bg-card object-contain"
        />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="picker-text" className="text-body font-semibold">
          <T k="scanner.pickerTextHint" />
        </label>
        <TextArea
          id="picker-text"
          lang="ja"
          rows={3}
          value={state.text}
          onChange={(event) => picker.edit(event.target.value)}
          aria-describedby="picker-reading"
        />
        <div id="picker-reading" role="status" className="text-small text-muted-foreground" data-testid="reading-notice">
          <ReadingText kind={notice} />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {canRetry ? (
          <Button variant="outline" onClick={picker.retry}>
            <T k="scanner.pickerRetry" />
          </Button>
        ) : null}
        {notice.kind === "needsSetup" || notice.kind === "unauthorized" ? (
          <Button variant="outline" onClick={() => void commands.openSettings()}>
            <T k="scanner.pickerOpenSettings" />
          </Button>
        ) : null}
      </div>

      <VoiceEditor
        audio={capture.audio}
        choice={picker.voiceChoice}
        voice={picker.voice}
        onRange={picker.selectVoiceRange}
        onNoAudio={picker.setNoAudio}
      />

      {picker.result && renderActions ? renderActions(picker.result) : null}
    </main>
  );
}

function ReadingText({ kind }: { kind: ReturnType<typeof readingNotice> }) {
  const { t } = useT();
  switch (kind.kind) {
    case "none":
      return null;
    case "reading":
      return <T k="scanner.pickerReading" />;
    case "text":
      return null;
    case "empty":
      return <T k="scanner.pickerNoText" />;
    case "notAssigned":
      return <T k="scanner.pickerNotAssigned" />;
    case "failed":
      return <TableText segments={t("scanner.pickerReadFailed", { message: kind.message })} />;
    case "needsSetup":
      return <T k="scanner.pickerNeedsSetup" />;
    case "unauthorized":
      return <T k="scanner.pickerUnauthorized" />;
    case "unreachable":
      return <T k="scanner.testUnreachable" />;
  }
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
