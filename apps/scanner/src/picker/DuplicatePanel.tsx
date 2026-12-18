// The server already has this sentence from this Source (409 `duplicate_mined_sentence`).
// Shows the sentence it has and offers Merge, which adds the picked Target Words to it, or
// Cancel, which leaves everything as it was. Where both have a Snapshot or a Voice Clip the
// Learner chooses which to keep: the server keeps the existing one unless told to replace it.

import type { MinedSentence } from "@vjt/api-client";
import { useEffect, useId, useRef } from "react";

import { T, TableText } from "../components/Text.tsx";
import { Button } from "../components/ui.tsx";
import { useT } from "@vjt/core";

export interface DuplicatePanelProps {
  existing: MinedSentence;
  /** The save has a Voice Clip, so a Voice Clip on both sides is a choice. */
  hasNewVoiceClip: boolean;
  replaceSnapshot: boolean;
  replaceVoiceClip: boolean;
  onReplace(slot: "snapshot" | "voiceClip", replace: boolean): void;
  onMerge(): void;
  onCancel(): void;
  busy: boolean;
}

export function DuplicatePanel({
  existing,
  hasNewVoiceClip,
  replaceSnapshot,
  replaceVoiceClip,
  onReplace,
  onMerge,
  onCancel,
  busy,
}: DuplicatePanelProps) {
  const { t } = useT();
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  // The panel appears where the Learner is not looking; bring it into view and say it.
  useEffect(() => {
    panel.current?.focus();
    panel.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-md border border-border bg-card p-3 text-card-foreground outline-none"
      data-testid="duplicate-panel"
    >
      <h2 id={`${id}-title`} className="text-title-sm font-semibold">
        <T k="mining.duplicateTitle" />
      </h2>
      <p className="text-small text-muted-foreground">
        <T k="mining.duplicateBody" />
      </p>
      <p lang="ja" className="text-title-sm" data-testid="duplicate-existing">
        {existing.text}
      </p>
      {existing.source !== "" ? (
        <p className="text-small text-muted-foreground">
          <TableText segments={t("mining.source", { source: existing.source })} />
        </p>
      ) : null}
      {existing.targets.length > 0 ? (
        <p className="text-small text-muted-foreground">
          <TableText segments={t("scanner.pickerDuplicateTargets", { words: existing.targets.map((w) => w.spelling).join("、") })} />
        </p>
      ) : null}

      {existing.hasSnapshot ? (
        <Choice
          name={`${id}-snapshot`}
          question="scanner.pickerMergeSnapshotQuestion"
          keep="scanner.pickerKeepSnapshot"
          replaceWith="scanner.pickerUseNewSnapshot"
          replace={replaceSnapshot}
          onChange={(value) => onReplace("snapshot", value)}
        />
      ) : null}
      {existing.hasVoiceClip && hasNewVoiceClip ? (
        <Choice
          name={`${id}-voice`}
          question="scanner.pickerMergeVoiceQuestion"
          keep="scanner.pickerKeepVoice"
          replaceWith="scanner.pickerUseNewVoice"
          replace={replaceVoiceClip}
          onChange={(value) => onReplace("voiceClip", value)}
        />
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" onClick={onCancel} disabled={busy}>
          <T k="common.cancel" />
        </Button>
        <Button onClick={onMerge} disabled={busy}>
          <T k="mining.merge" />
        </Button>
      </div>
    </section>
  );
}

type ChoiceKey = "scanner.pickerMergeSnapshotQuestion" | "scanner.pickerMergeVoiceQuestion";
type KeepKey = "scanner.pickerKeepSnapshot" | "scanner.pickerKeepVoice";
type ReplaceKey = "scanner.pickerUseNewSnapshot" | "scanner.pickerUseNewVoice";

/** Keep what the sentence has, or take what is being saved. */
function Choice({
  name,
  question,
  keep,
  replaceWith,
  replace,
  onChange,
}: {
  name: string;
  question: ChoiceKey;
  keep: KeepKey;
  replaceWith: ReplaceKey;
  replace: boolean;
  onChange(replace: boolean): void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-small text-foreground">
        <T k={question} />
      </legend>
      <label className="flex items-center gap-2 text-small">
        <input type="radio" name={name} className="accent-primary" checked={!replace} onChange={() => onChange(false)} />
        <T k={keep} />
      </label>
      <label className="flex items-center gap-2 text-small">
        <input type="radio" name={name} className="accent-primary" checked={replace} onChange={() => onChange(true)} />
        <T k={replaceWith} />
      </label>
    </fieldset>
  );
}
