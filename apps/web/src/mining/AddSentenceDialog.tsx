import type { ApiClient, MinedSentence, MinedSentenceTarget, MinedSource } from "@vjt/api-client";
import { MAX_TARGET_WORDS, translatePlain, useT, type MiningFailure, type MiningLibrary } from "@vjt/core";
import { useId, useRef, useState } from "react";

import { T } from "@/components/Text.tsx";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FailureNote } from "./EditSentenceDialog.tsx";
import { SnapshotError, snapshotFromPicture, type SnapshotFailure } from "./snapshotImage.ts";
import { TargetPicker } from "./TargetPicker.tsx";

type Picture =
  | { status: "none" }
  | { status: "preparing" }
  | { status: "ready"; name: string; snapshot: Blob }
  | { status: "failed"; reason: SnapshotFailure };

const PICTURE_FAILURE_KEY = {
  unreadable: "mining.pictureUnreadable",
  too_large: "mining.pictureTooLarge",
  unsupported: "mining.pictureUnsupported",
} as const;

/**
 * Mine by hand (GLOSSARY: Mining, issue #151): type or paste a sentence, pick at
 * least one Target Word from its clickable words, name a Source if you like and
 * attach a picture, which is shrunk to a WebP Snapshot in the browser
 * (`snapshotFromPicture`). There is no Voice Clip upload on the web.
 *
 * When the server says the Learner already has the sentence (same text and
 * Source) the dialog shows that sentence and offers Merge, which saves again
 * with `merge`, or Cancel, which leaves nothing changed. If both the kept
 * sentence and the new save have a picture, the Learner chooses which to keep.
 */
export function AddSentenceDialog({
  client,
  sources,
  save,
  onClose,
}: {
  client: ApiClient;
  /** The Sources the Learner already uses, offered as suggestions for the Source box. */
  sources: MinedSource[];
  save: MiningLibrary["save"];
  onClose: () => void;
}) {
  const { language } = useT();
  const listId = useId();
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [targets, setTargets] = useState<MinedSentenceTarget[]>([]);
  const [picture, setPicture] = useState<Picture>({ status: "none" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MiningFailure | null>(null);
  const [duplicate, setDuplicate] = useState<MinedSentence | null>(null);
  const [replacePicture, setReplacePicture] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const snapshot = picture.status === "ready" ? picture.snapshot : undefined;
  const ready = text.trim() !== "" && targets.length > 0 && picture.status !== "preparing" && !busy;

  // Which choice of picture is the current one: a conversion that finishes after
  // the picture was removed, or another one was chosen, is dropped.
  const pictureRun = useRef(0);

  function removePicture() {
    pictureRun.current += 1;
    if (fileInput.current) fileInput.current.value = "";
    setPicture({ status: "none" });
  }

  async function choosePicture(file: File | undefined) {
    const run = ++pictureRun.current;
    if (!file) {
      setPicture({ status: "none" });
      return;
    }
    setPicture({ status: "preparing" });
    try {
      const snapshot = await snapshotFromPicture(file);
      if (run === pictureRun.current) setPicture({ status: "ready", name: file.name, snapshot });
    } catch (error) {
      if (run === pictureRun.current) {
        setPicture({ status: "failed", reason: error instanceof SnapshotError ? error.reason : "unreadable" });
      }
    }
  }

  async function submit(merge: boolean) {
    setBusy(true);
    setFailure(null);
    const result = await save({
      text: text.trim(),
      source: source.trim(),
      targets,
      snapshot,
      merge,
      replaceSnapshot: merge && replacePicture,
    });
    setBusy(false);
    if (result.ok) {
      onClose();
    } else if (result.code === "duplicate_mined_sentence" && result.existing) {
      setDuplicate(result.existing);
      setReplacePicture(false);
    } else {
      setDuplicate(null);
      setFailure(result);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="add-sentence-dialog">
        <DialogHeader>
          <DialogTitle>
            <T k="mining.addTitle" />
          </DialogTitle>
          <DialogDescription>
            <T k="mining.addBody" />
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready && !duplicate) void submit(false);
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="add-sentence-text">
              <T k="mining.textLabel" />
            </Label>
            <textarea
              id="add-sentence-text"
              lang="ja"
              rows={3}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setDuplicate(null);
              }}
              className="min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 font-serif text-body text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-small font-medium text-muted-foreground">
              <T k="mining.targetsLabel" />
            </span>
            <TargetPicker client={client} text={text} targets={targets} onChange={setTargets} />
            {text.trim() !== "" && targets.length === 0 ? (
              <p className="text-caption text-muted-foreground">
                <T k="mining.needTarget" />
              </p>
            ) : null}
            {targets.length >= MAX_TARGET_WORDS ? (
              <p className="text-caption text-muted-foreground">{translatePlain(language, "errors.too_many_targets")}</p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="add-sentence-source">
              <T k="mining.sourceLabel" />
            </Label>
            <Input
              id="add-sentence-source"
              value={source}
              list={listId}
              onChange={(event) => {
                setSource(event.target.value);
                setDuplicate(null);
              }}
            />
            <datalist id={listId}>
              {sources
                .filter((s) => s.source !== "")
                .map((s) => (
                  <option key={s.source} value={s.source} />
                ))}
            </datalist>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="add-sentence-picture">
              <T k="mining.pictureLabel" />
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="add-sentence-picture"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                ref={fileInput}
                onChange={(event) => void choosePicture(event.target.files?.[0])}
                className="min-w-0 text-small text-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-2 file:text-small file:text-foreground"
              />
              {picture.status !== "none" ? (
                <Button type="button" variant="ghost" onClick={removePicture}>
                  <T k="mining.pictureRemove" />
                </Button>
              ) : null}
            </div>
            {picture.status === "ready" ? (
              <p className="text-caption text-muted-foreground" data-testid="picture-ready">
                <T k="mining.pictureReady" params={{ name: picture.name, size: Math.ceil(picture.snapshot.size / 1024) }} />
              </p>
            ) : picture.status === "failed" ? (
              <p role="alert" className="text-small text-destructive">
                <T k={PICTURE_FAILURE_KEY[picture.reason]} />
              </p>
            ) : (
              <p className="text-caption text-muted-foreground">
                <T k="mining.pictureHint" />
              </p>
            )}
          </div>

          {failure ? <FailureNote failure={failure} /> : null}

          {duplicate ? (
            <DuplicatePanel
              existing={duplicate}
              bothHavePictures={duplicate.hasSnapshot && snapshot !== undefined}
              replacePicture={replacePicture}
              onReplacePicture={setReplacePicture}
              busy={busy}
              onMerge={() => void submit(true)}
              onCancel={() => setDuplicate(null)}
            />
          ) : (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                <T k="common.cancel" />
              </Button>
              <Button type="submit" disabled={!ready}>
                <T k={busy ? "mining.saving" : "mining.addSave"} />
              </Button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DuplicatePanel({
  existing,
  bothHavePictures,
  replacePicture,
  onReplacePicture,
  busy,
  onMerge,
  onCancel,
}: {
  existing: MinedSentence;
  bothHavePictures: boolean;
  replacePicture: boolean;
  onReplacePicture: (replace: boolean) => void;
  busy: boolean;
  onMerge: () => void;
  onCancel: () => void;
}) {
  const name = useId();
  return (
    <section
      aria-labelledby={`${name}-title`}
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      data-testid="duplicate-panel"
    >
      <h3 id={`${name}-title`} className="text-body font-semibold text-foreground">
        <T k="mining.duplicateTitle" />
      </h3>
      <p className="text-small text-muted-foreground">
        <T k="mining.duplicateBody" />
      </p>
      <p lang="ja" className="font-serif text-title-sm text-foreground">
        {existing.text}
      </p>
      {existing.source !== "" ? (
        <p className="text-caption text-muted-foreground">
          <T k="mining.source" params={{ source: existing.source }} />
        </p>
      ) : null}
      {bothHavePictures ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-small text-foreground">
            <T k="mining.mergePictureQuestion" />
          </legend>
          <label className="flex items-center gap-2 text-small text-foreground">
            <input type="radio" name={name} checked={!replacePicture} onChange={() => onReplacePicture(false)} />
            <T k="mining.keepExistingPicture" />
          </label>
          <label className="flex items-center gap-2 text-small text-foreground">
            <input type="radio" name={name} checked={replacePicture} onChange={() => onReplacePicture(true)} />
            <T k="mining.useNewPicture" />
          </label>
        </fieldset>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          <T k="common.cancel" />
        </Button>
        <Button type="button" onClick={onMerge} disabled={busy}>
          <T k="mining.merge" />
        </Button>
      </div>
    </section>
  );
}
