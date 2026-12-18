// One capture, ready to mine: its window and Snapshot, the sentence to correct, the Target
// Words to pick, the Source, the Voice Clip and the Save button. It is made afresh for each
// capture (`key`), so what the Learner picked for one never carries over to the next.

import type { MinedSentenceTarget } from "@vjt/api-client";
import { MAX_SENTENCE_LENGTH, MAX_SOURCE_LENGTH, sentenceLength, useT } from "@vjt/core";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import { useBridge } from "../app/bridge.tsx";
import { useSettingsView } from "../app/settingsView.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Button, Note, Notice, TextArea } from "../components/ui.tsx";
import type { CaptureInfo } from "../ipc/types.ts";
import { DuplicatePanel } from "./DuplicatePanel.tsx";
import type { PickerExtension } from "./extension.ts";
import { readingNotice } from "./pickerState.ts";
import { SaveFailureNotice } from "./SaveFailureNotice.tsx";
import { SourceField } from "./SourceField.tsx";
import { defaultSource, sourceMemoryChange, sourceSuggestions } from "./source.ts";
import { holdsPickerOpen, IDLE_ADDITION, isEarlierNotice, UNCHECKED } from "./studyList.ts";
import { StudyListField } from "./StudyListField.tsx";
import { EarlierAdditions, StudyListResult } from "./StudyListResult.tsx";
import { TargetWords } from "./TargetWords.tsx";
import type { PickerModel } from "./usePicker.ts";
import { useSaveSentence } from "./useSaveSentence.ts";
import type { StudyListAdditionModel } from "./useStudyListAddition.ts";
import { useStudyListOption } from "./useStudyListOption.ts";
import type { StudyListsModel } from "./useStudyLists.ts";
import { VoiceEditor } from "./VoiceEditor.tsx";

/** How long "Saved" stays up before the picker puts itself away, so it is not in the way mid-game. */
export const SAVED_CLOSE_DELAY_MS = 1500;

const NO_SOURCES: Record<string, string> = {};

export function CaptureEditor({
  picker,
  capture,
  studyLists,
  additions,
  extension,
}: {
  picker: PickerModel;
  capture: CaptureInfo;
  /** The Learner's MaruMori Study Lists, kept for the Scanner's session by the picker window. */
  studyLists: StudyListsModel;
  /** The words being added to a Study List, for this capture and earlier ones; kept by the picker window. */
  additions: StudyListAdditionModel;
  extension: PickerExtension | undefined;
}) {
  const { t, tp } = useT();
  const { commands } = useBridge();
  const settings = useSettingsView();
  const { state } = picker;
  const meta = capture.window;
  const remembered = settings.status === "ready" ? settings.view.settings.rememberedSources : NO_SOURCES;

  const [targets, setTargets] = useState<MinedSentenceTarget[]>([]);
  // `null` until the Learner types in the Source box: it then follows the default.
  const [sourceEdit, setSourceEdit] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const defaults = defaultSource(meta, remembered);
  const source = sourceEdit ?? defaults.value;
  const willRemember = sourceMemoryChange(meta, remembered, source).kind === "remember";

  // "Add to a MaruMori Study List": the lists are asked for when the picker opens on a capture.
  const { ensure: ensureStudyLists } = studyLists;
  useEffect(() => {
    ensureStudyLists();
  }, [ensureStudyLists]);
  const studyListOption = useStudyListOption(
    studyLists.state,
    settings.status === "ready" ? settings.view.settings.marumoriStudyList : UNCHECKED,
    commands,
  );
  const { run: addToStudyList, entries } = additions;
  const captureId = capture.id;
  const targetList = studyListOption.selected;
  // Once the sentence is saved, the words go to the chosen list. The save does not wait for it
  // and does not depend on it: the call has its own states, which the "Saved" screen shows.
  const withStudyList = useMemo<PickerExtension>(
    () => ({
      render: extension?.render,
      afterSave: async (saved) => {
        if (targetList) {
          void addToStudyList({
            captureId,
            sentence: saved.sentence.text,
            listKey: targetList.key,
            listTitle: targetList.title,
            targets: saved.targets,
          });
        }
        await extension?.afterSave?.(saved);
      },
    }),
    [extension, targetList, addToStudyList, captureId],
  );

  const save = useSaveSentence({
    api: picker.api,
    commands,
    result: picker.result,
    window: meta,
    remembered,
    extension: withStudyList,
  });
  const saveState = save.state;
  const saving = saveState.status === "saving";

  // The Sources the Learner already has, as suggestions. They are a convenience: no answer is fine.
  const { api } = picker;
  useEffect(() => {
    let live = true;
    void api.listSources().then((outcome) => {
      if (live && outcome.kind === "ok") setSuggestions(sourceSuggestions(outcome.sources));
    });
    return () => {
      live = false;
    };
  }, [api]);

  const text = state.text.trim();
  const length = sentenceLength(text);
  const tooLong = length > MAX_SENTENCE_LENGTH;
  const sourceTooLong = sentenceLength(source.trim()) > MAX_SOURCE_LENGTH;
  const voiceFailed = picker.voice.status === "failed";
  const targetsKey = targets.map((target) => `${target.entSeq}:${target.spelling}`).join("|");

  // A question or an error about the old sentence, Source or words is moot once they change.
  const { edited } = save;
  useEffect(() => {
    edited();
  }, [edited, state.text, source, targetsKey]);

  const canSave =
    picker.result !== null &&
    text !== "" &&
    !tooLong &&
    targets.length > 0 &&
    !sourceTooLong &&
    !voiceFailed &&
    (saveState.status === "idle" || saveState.status === "failed");

  const { submit } = save;
  const startSave = () => submit({ text, source, targets });

  // Ctrl+Enter saves and Esc cancels, wherever the focus is (the Learner may be mid-game).
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    // Esc and Enter belong to the input method while a word is being converted.
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (saveState.status === "duplicate") save.cancelDuplicate();
      else void commands.hideWindow();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (canSave) startSave();
    }
  });
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // "Saved" is only a moment: the picker puts itself away and the Learner is back in the game.
  // It waits while the words are being added, and stays when a word needs the Learner's attention.
  // That includes words of an earlier sentence that still need the Learner (see below).
  const addition = entries.find((entry) => entry.captureId === captureId)?.state ?? IDLE_ADDITION;
  const earlier = entries.filter((entry) => isEarlierNotice(entry, captureId));
  const holdOpen = holdsPickerOpen(addition) || earlier.length > 0;
  useEffect(() => {
    if (saveState.status !== "saved" || holdOpen) return;
    const timer = setTimeout(() => void commands.hideWindow(), SAVED_CLOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [commands, saveState.status, holdOpen]);

  const notice = readingNotice(state.ocr);
  const windowTitleText = meta?.title.trim() ? meta.title : null;
  const canRetry = state.ocr.status === "done" && notice.kind !== "text";
  const saveContext = useMemo(
    () => (picker.result ? { result: picker.result, targets, source, saving } : null),
    [picker.result, targets, source, saving],
  );

  if (saveState.status === "saved") {
    return (
      <main className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
        <EarlierAdditions entries={earlier} onDismiss={additions.dismiss} />
        <Notice tone="success" role="status" data-testid="saved">
          <p lang="ja" className="text-body">
            <TableText
              segments={t(saveState.merged ? "scanner.pickerMerged" : "scanner.pickerSaved", {
                sentence: saveState.sentence.text,
              })}
            />
          </p>
        </Notice>
        <StudyListResult addition={addition} />
        <div>
          <Button variant="outline" onClick={() => void commands.hideWindow()}>
            <T k="scanner.close" />
          </Button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-4 p-6 pb-0">
      <EarlierAdditions entries={earlier} onDismiss={additions.dismiss} />
      <h1 className="text-title font-semibold">
        <T k="scanner.pickerTitle" />
      </h1>

      <section aria-label={tp("scanner.pickerWindow")} className="flex flex-col gap-1">
        {meta ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-small">
            <dt className="font-semibold text-muted-foreground">
              <T k="scanner.pickerWindow" />
            </dt>
            <dd className="min-w-0 break-words" data-testid="window-title">
              {windowTitleText ?? <T k="scanner.pickerUntitled" />}
            </dd>
            <dt className="font-semibold text-muted-foreground">
              <T k="scanner.pickerProgram" />
            </dt>
            <dd className="min-w-0 break-words" data-testid="window-process">
              {meta.process}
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
            alt={tp("scanner.pickerSnapshotAlt", { window: windowTitleText ?? "" })}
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
          aria-invalid={tooLong ? true : undefined}
        />
        <div id="picker-reading" role="status" className="text-small text-muted-foreground" data-testid="reading-notice">
          <ReadingText kind={notice} />
        </div>
        {tooLong ? (
          <p role="alert" className="text-small text-destructive" data-testid="too-long">
            <TableText segments={t("scanner.pickerTextTooLong", { count: length, max: MAX_SENTENCE_LENGTH })} />
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        {canRetry ? (
          <Button variant="outline" onClick={picker.retry}>
            <T k="scanner.pickerRetry" />
          </Button>
        ) : null}
        {notice.kind === "needsSetup" || notice.kind === "unauthorized" || notice.kind === "tokenUnreadable" ? (
          <Button variant="outline" onClick={() => void commands.openSettings()}>
            <T k="scanner.pickerOpenSettings" />
          </Button>
        ) : null}
      </div>

      <section aria-labelledby="picker-words-heading" className="flex flex-col gap-2">
        <h2 id="picker-words-heading" className="text-title-sm font-semibold">
          <T k="mining.targetsLabel" />
        </h2>
        <TargetWords client={api.client} text={tooLong ? "" : state.text} targets={targets} onChange={setTargets} />
        {text !== "" && targets.length === 0 ? (
          <Note>
            <T k="scanner.pickerNeedWord" />
          </Note>
        ) : null}
      </section>

      <StudyListField studyLists={studyLists} option={studyListOption} disabled={saving} />

      <SourceField
        value={source}
        onChange={setSourceEdit}
        suggestions={suggestions}
        program={meta && meta.process.trim() !== "" ? meta.process : null}
        remembered={defaults.remembered}
        willRemember={willRemember}
        disabled={saving}
        onForget={() => {
          if (!meta) return;
          void commands
            .forgetSource(meta.process)
            .then(() => setSourceEdit(null))
            .catch(() => undefined);
        }}
      />

      <VoiceEditor
        audio={capture.audio}
        choice={picker.voiceChoice}
        voice={picker.voice}
        onRange={picker.selectVoiceRange}
        onNoAudio={picker.setNoAudio}
      />

      {saveContext ? extension?.render?.(saveContext) : null}

      {saveState.status === "duplicate" ? (
        <DuplicatePanel
          existing={saveState.existing}
          hasNewVoiceClip={picker.voice.status === "ready"}
          replaceSnapshot={saveState.replaceSnapshot}
          replaceVoiceClip={saveState.replaceVoiceClip}
          onReplace={save.replace}
          onMerge={save.merge}
          onCancel={save.cancelDuplicate}
          busy={false}
        />
      ) : null}
      {saveState.status === "failed" ? <SaveFailureNotice failure={saveState.failure} /> : null}

      <div className="sticky bottom-0 -mx-6 flex flex-col gap-2 border-t border-border bg-background px-6 py-3">
        {voiceFailed ? (
          <Note>
            <T k="scanner.pickerSaveVoiceFailed" />
          </Note>
        ) : null}
        {saving && picker.voice.status === "encoding" ? (
          <Note>
            <T k="scanner.pickerSaveWaitClip" />
          </Note>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={startSave} disabled={!canSave}>
            <T k={saving ? "mining.saving" : "mining.save"} />
          </Button>
          <Button variant="outline" onClick={() => void commands.hideWindow()}>
            <T k="common.cancel" />
          </Button>
          <span className="text-small text-muted-foreground">
            <T k="scanner.pickerSaveHint" />
          </span>
        </div>
      </div>
    </main>
  );
}

function ReadingText({ kind }: { kind: ReturnType<typeof readingNotice> }) {
  const { t } = useT();
  switch (kind.kind) {
    case "none":
    case "text":
      return null;
    case "reading":
      return <T k="scanner.pickerReading" />;
    case "empty":
      return <T k="scanner.pickerNoText" />;
    case "notAssigned":
      return <T k="scanner.pickerNotAssigned" />;
    case "failed":
      return <TableText segments={t("scanner.pickerReadFailed", { message: kind.message })} />;
    case "needsSetup":
      return <T k="scanner.pickerNeedsSetup" />;
    case "tokenUnreadable":
      return <TableText segments={t("scanner.tokenUnreadable", { message: kind.message })} />;
    case "unauthorized":
      return <T k="scanner.pickerUnauthorized" />;
    case "unreachable":
      return <T k="scanner.testUnreachable" />;
  }
}
