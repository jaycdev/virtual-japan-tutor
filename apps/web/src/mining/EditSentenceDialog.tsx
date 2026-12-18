import type { ApiClient, MinedSentence, MinedSentenceEdit, MinedSentenceTarget } from "@vjt/api-client";
import { sameTarget, type MiningFailure, type MiningLibrary } from "@vjt/core";
import { useState } from "react";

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
import { TargetPicker } from "./TargetPicker.tsx";

/** One line for what an action answered with: the server's words, or the duplicate's own panel. */
export function FailureNote({ failure, duplicate }: { failure: MiningFailure; duplicate?: boolean }) {
  if (duplicate && failure.existing) {
    return (
      <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive p-3 text-small text-destructive">
        <p>
          <T k="mining.editDuplicate" />
        </p>
        <p lang="ja" className="font-serif text-foreground">
          {failure.existing.text}
        </p>
        {failure.existing.source !== "" ? (
          <p className="text-caption text-muted-foreground">
            <T k="mining.source" params={{ source: failure.existing.source }} />
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <p role="alert" className="text-small text-destructive">
      {failure.message}
    </p>
  );
}

/**
 * Edit a Mined Sentence (issue #151): its text, its Source and its Target Words,
 * which are picked from the clickable words of the sentence as it stands in the
 * box. Only what changed is sent. The server re-tokenizes nothing and keeps the
 * Snapshot and Voice Clip; it refuses a text that makes a duplicate (shown, with
 * the sentence it would copy) and deletes the sentence when no Target Word is
 * left, which is why that asks first. Mounted per sentence (`key`), so each
 * edit starts from the sentence as it was.
 */
export function EditSentenceDialog({
  client,
  sentence,
  edit,
  onClose,
}: {
  client: ApiClient;
  sentence: MinedSentence;
  edit: MiningLibrary["edit"];
  onClose: () => void;
}) {
  const [text, setText] = useState(sentence.text);
  const [source, setSource] = useState(sentence.source);
  const [targets, setTargets] = useState<MinedSentenceTarget[]>(sentence.targets);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MiningFailure | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const patch: MinedSentenceEdit = {};
  if (text.trim() !== sentence.text) patch.text = text.trim();
  if (source.trim() !== sentence.source) patch.source = source.trim();
  if (
    targets.length !== sentence.targets.length ||
    targets.some((target, i) => !sameTarget(target, sentence.targets[i]!))
  ) {
    patch.targets = targets;
  }
  const changed = Object.keys(patch).length > 0;

  async function save() {
    setBusy(true);
    setFailure(null);
    const result = await edit(sentence.id, patch);
    setBusy(false);
    setConfirmingDelete(false);
    if (result.ok) onClose();
    else setFailure(result);
  }

  function submit() {
    // Saving with no Target Word left deletes the sentence: say so first.
    if (targets.length === 0) setConfirmingDelete(true);
    else void save();
  }

  return (
    <>
      <Dialog open={!confirmingDelete} onOpenChange={(open) => !open && !busy && onClose()}>
        <DialogContent className="sm:max-w-2xl" data-testid="edit-sentence-dialog">
          <DialogHeader>
            <DialogTitle>
              <T k="mining.editTitle" />
            </DialogTitle>
            <DialogDescription>
              <T k="mining.editBody" />
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (changed && text.trim() !== "" && !busy) submit();
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="edit-sentence-text">
                <T k="mining.textLabel" />
              </Label>
              <textarea
                id="edit-sentence-text"
                lang="ja"
                rows={3}
                value={text}
                onChange={(event) => setText(event.target.value)}
                className="min-h-11 w-full rounded-lg border border-input bg-background px-3 py-2 font-serif text-body text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="edit-sentence-source">
                <T k="mining.sourceLabel" />
              </Label>
              <Input id="edit-sentence-source" value={source} onChange={(event) => setSource(event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-small font-medium text-muted-foreground">
                <T k="mining.targetsLabel" />
              </span>
              <TargetPicker client={client} text={text} targets={targets} onChange={setTargets} />
            </div>
            {failure ? <FailureNote failure={failure} duplicate={failure.code === "duplicate_mined_sentence"} /> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
                <T k="common.cancel" />
              </Button>
              <Button type="submit" disabled={busy || !changed || text.trim() === ""}>
                <T k={busy ? "mining.saving" : "mining.save"} />
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmingDelete} onOpenChange={(open) => !open && !busy && setConfirmingDelete(false)}>
        <DialogContent data-testid="empty-targets-dialog">
          <DialogHeader>
            <DialogTitle>
              <T k="mining.emptyTargetsTitle" />
            </DialogTitle>
            <DialogDescription>
              <T k="mining.emptyTargetsBody" />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmingDelete(false)} disabled={busy}>
              <T k="mining.deleteKeep" />
            </Button>
            <Button variant="destructive" onClick={() => void save()} disabled={busy}>
              <T k="mining.emptyTargetsConfirm" />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
