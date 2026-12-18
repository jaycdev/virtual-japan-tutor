// The Mining Library page (GLOSSARY: Mining Library, issue #151): every Mined
// Sentence of the Learner, newest first, a page at a time like the Story Library.
// The Source and word filters ride the URL (?source=…, ?word=<entSeq>), so a
// reload, Back or a shared link lands on the same view. Each row is the
// Dictionary Entry's card (Snapshot, highlighted sentence, Voice Clip, Source,
// blurred translation) plus its Target Words as chips; the actions are Edit,
// Delete, asking for a translation again, and Add sentence (mining by hand).
import type { ApiClient, MinedSentence } from "@vjt/api-client";
import {
  translatePlain,
  useMinedVoiceClips,
  useMiningLibrary,
  useT,
  type InterfaceLanguage,
  type MiningFailure,
  type MiningLibrary as MiningLibraryApi,
  type ReadAloudPlayer,
  type SnapshotHost,
  type VoiceClips,
} from "@vjt/core";
import { MoreHorizontal, Pencil, Plus, Trash2, X, Languages } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

import { T } from "@/components/Text.tsx";
import { EmptyState, ErrorState, SkeletonLines } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AddSentenceDialog } from "./AddSentenceDialog.tsx";
import { EditSentenceDialog } from "./EditSentenceDialog.tsx";
import { blobSnapshotHost, createVoiceClipPlayer } from "./media.ts";
import { HighlightedSentence, Snapshot, Translation, VoiceClipButton } from "./MinedSentences.tsx";

export interface MiningLibraryProps {
  client: ApiClient;
  /** Overrides the Voice Clip player (tests; the app plays through an audio element). */
  createPlayer?: () => ReadAloudPlayer;
  snapshotHost?: SnapshotHost;
  /** Waits before a sentence without a translation is read again; only the tests shorten them. */
  translationDelaysMs?: readonly number[];
}

/** The Source select's values: "all" and "none" are not Sources, everything else is `src:<Source>`. */
const ALL_SOURCES = "all";
const NO_SOURCE = "none";

export function MiningLibrary({
  client,
  createPlayer = createVoiceClipPlayer,
  snapshotHost = blobSnapshotHost,
  translationDelaysMs,
}: MiningLibraryProps) {
  const { tp, language } = useT();
  const [params, setParams] = useSearchParams();
  // `?source=` with nothing after it is the filter "no Source"; no parameter is no filter.
  const source = params.has("source") ? (params.get("source") ?? "") : undefined;
  const wordParam = params.get("word");
  const entSeq = wordParam !== null && /^\d+$/.test(wordParam) ? Number(wordParam) : undefined;

  const library = useMiningLibrary(client, { entSeq, source }, { translationDelaysMs });
  const clips = useMinedVoiceClips(client, createPlayer);

  const [editing, setEditing] = useState<MinedSentence | null>(null);
  const [adding, setAdding] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<MinedSentence | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFailure, setDeleteFailure] = useState<MiningFailure | null>(null);

  function setFilter(key: "source" | "word", value: string | null) {
    // Composed from the router's own latest params, as the Story Library does, so
    // two quick changes stack instead of one undoing the other.
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteFailure(null);
    const result = await library.remove(pendingDelete.id);
    setDeleting(false);
    if (result.ok) setPendingDelete(null);
    else setDeleteFailure(result);
  }

  const page = library.library.status === "ready" ? library.library.page : null;
  // The last sentence of a later page was just deleted: the page is empty while the
  // hook reads the new last page, which is neither "nothing mined" nor a range.
  const steppingBack = page !== null && page.items.length === 0 && page.total > 0 && page.offset > 0;
  const filtered = source !== undefined || entSeq !== undefined;
  // The word filter's label is the spelling the sentences on screen were mined with.
  const wordSpelling =
    entSeq === undefined
      ? null
      : (page?.items.flatMap((s) => s.targets).find((t) => t.entSeq === entSeq)?.spelling ?? null);

  return (
    <div className="flex flex-col gap-6" data-testid="mining-library">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-display font-semibold text-foreground">
            <T k="nav.mining" />
          </h1>
          <p className="text-small text-muted-foreground">
            <T k="mining.libraryIntro" />
          </p>
        </div>
        <Button onClick={() => setAdding(true)} data-testid="mining-add">
          <Plus aria-hidden="true" />
          <T k="mining.add" />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3" data-testid="mining-filters">
        <label className="flex items-center gap-2 text-small text-muted-foreground">
          <T k="mining.sourceFilterLabel" />
          <select
            value={source === undefined ? ALL_SOURCES : source === "" ? NO_SOURCE : `src:${source}`}
            onChange={(event) => {
              const value = event.target.value;
              if (value === ALL_SOURCES) setFilter("source", null);
              else if (value === NO_SOURCE) setFilter("source", "");
              else setFilter("source", value.slice("src:".length));
            }}
            className="h-9 max-w-64 rounded-md border border-input bg-background px-2 text-small text-foreground"
            data-testid="source-filter"
          >
            <option value={ALL_SOURCES}>{tp("mining.allSources")}</option>
            {sourceOptions(library.sources, source, language).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {entSeq !== undefined ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary py-0.5 pr-1 pl-3 text-small text-secondary-foreground"
            data-testid="word-filter"
          >
            <T
              k="mining.wordFilter"
              params={{ word: wordSpelling ?? translatePlain(language, "mining.wordFilterUnknown") }}
            />
            <button
              type="button"
              aria-label={tp("mining.clearWordFilter")}
              onClick={() => setFilter("word", null)}
              className="rounded-full p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          </span>
        ) : null}
        {library.sources.status === "error" ? (
          <p role="alert" className="flex items-center gap-2 text-small text-destructive">
            <T k="mining.sourcesFailed" params={{ message: library.sources.message }} />
            <Button variant="outline" onClick={library.reloadSources}>
              <T k="common.retry" />
            </Button>
          </p>
        ) : null}
      </div>

      {library.library.status === "error" ? (
        <ErrorState
          message={<T k="mining.loadFailed" params={{ message: library.library.message }} />}
          onRetry={library.reload}
        />
      ) : null}

      {library.library.status === "loading" || steppingBack ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Card key={i} className="px-6">
              <SkeletonLines lines={3} />
            </Card>
          ))}
        </div>
      ) : null}

      {page && page.items.length > 0 ? (
        <ul className="flex list-none flex-col gap-3" data-testid="mining-list">
          {page.items.map((sentence) => (
            <li key={sentence.id} data-testid={`mined-sentence-${sentence.id}`}>
              <MinedSentenceRow
                client={client}
                sentence={sentence}
                clips={clips}
                snapshotHost={snapshotHost}
                onFilterWord={(word) => setFilter("word", String(word))}
                onEdit={() => setEditing(sentence)}
                onAskDelete={() => {
                  setDeleteFailure(null);
                  setPendingDelete(sentence);
                }}
                retranslate={library.retranslate}
              />
            </li>
          ))}
        </ul>
      ) : page && !steppingBack ? (
        <Card className="gap-4 px-6" data-testid="mining-empty">
          {filtered ? (
            <EmptyState
              compact
              message={<T k="mining.emptyFiltered" />}
              action={
                <Button variant="outline" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                  <T k="mining.clearFilters" />
                </Button>
              }
            />
          ) : (
            <EmptyState
              compact
              message={<T k="mining.emptyAny" />}
              action={
                <Button variant="outline" onClick={() => setAdding(true)}>
                  <T k="mining.add" />
                </Button>
              }
            />
          )}
        </Card>
      ) : null}

      {page && !steppingBack && page.total > page.items.length ? (
        <div className="flex items-center justify-between gap-3" data-testid="mining-pager">
          <Button
            variant="outline"
            disabled={page.offset === 0}
            onClick={() => library.loadPage(Math.max(0, page.offset - page.limit))}
            data-testid="pager-newer"
          >
            <T k="mining.newer" />
          </Button>
          <p className="text-caption text-muted-foreground" data-testid="mining-page-summary">
            {translatePlain(language, "mining.pageRange", {
              from: page.offset + 1,
              to: Math.min(page.offset + page.items.length, page.total),
              total: page.total,
            })}
          </p>
          <Button
            variant="outline"
            disabled={page.offset + page.items.length >= page.total}
            onClick={() => library.loadPage(page.offset + page.items.length)}
            data-testid="pager-older"
          >
            <T k="mining.older" />
          </Button>
        </div>
      ) : null}

      {editing ? (
        <EditSentenceDialog
          key={editing.id}
          client={client}
          sentence={editing}
          edit={library.edit}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {adding ? (
        <AddSentenceDialog
          client={client}
          sources={library.sources.status === "ready" ? library.sources.sources : []}
          save={library.save}
          onClose={() => setAdding(false)}
        />
      ) : null}

      <Dialog open={pendingDelete !== null} onOpenChange={(open) => !open && !deleting && setPendingDelete(null)}>
        <DialogContent data-testid="delete-sentence-dialog">
          <DialogHeader>
            <DialogTitle>
              <T k="mining.deleteTitle" />
            </DialogTitle>
            <DialogDescription>
              <T k="mining.deleteBody" params={{ text: pendingDelete?.text ?? "" }} />
            </DialogDescription>
          </DialogHeader>
          {deleteFailure ? (
            <p role="alert" className="text-small text-destructive">
              {deleteFailure.message}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)} disabled={deleting}>
              <T k="mining.deleteKeep" />
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              <T k="mining.delete" />
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The Source select's options: "No Source" first, then each Source, most used first, with its count. */
function sourceOptions(
  sources: MiningLibraryApi["sources"],
  selected: string | undefined,
  language: InterfaceLanguage,
): Array<{ value: string; label: string }> {
  const listed = sources.status === "ready" ? sources.sources : [];
  const options = listed.map((s) =>
    s.source === ""
      ? { value: NO_SOURCE, label: translatePlain(language, "mining.sourceOption", { source: translatePlain(language, "mining.noSource"), count: s.count }) }
      : { value: `src:${s.source}`, label: translatePlain(language, "mining.sourceOption", { source: s.source, count: s.count }) },
  );
  // The filter in the URL stays selectable even once no sentence has that Source (or before the list lands).
  if (selected !== undefined) {
    const value = selected === "" ? NO_SOURCE : `src:${selected}`;
    if (!options.some((o) => o.value === value)) {
      options.push({ value, label: selected === "" ? translatePlain(language, "mining.noSource") : selected });
    }
  }
  return options;
}

function MinedSentenceRow({
  client,
  sentence,
  clips,
  snapshotHost,
  onFilterWord,
  onEdit,
  onAskDelete,
  retranslate,
}: {
  client: ApiClient;
  sentence: MinedSentence;
  clips: VoiceClips;
  snapshotHost: SnapshotHost;
  onFilterWord: (entSeq: number) => void;
  onEdit: () => void;
  onAskDelete: () => void;
  retranslate: MiningLibraryApi["retranslate"];
}) {
  const { tp } = useT();
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<MiningFailure | null>(null);

  async function askAgain() {
    setAsking(true);
    setFailure(null);
    const result = await retranslate(sentence.id);
    setAsking(false);
    if (!result.ok) setFailure(result);
  }

  return (
    <Card className="relative gap-2 px-6" data-testid={`mined-card-${sentence.id}`}>
      {sentence.hasSnapshot ? (
        <Snapshot client={client} id={sentence.id} version={sentence.updatedAt} host={snapshotHost} />
      ) : null}
      <div className="flex items-start gap-2">
        <HighlightedSentence sentence={sentence} />
        {sentence.hasVoiceClip ? <VoiceClipButton id={sentence.id} clips={clips} /> : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="-my-2 shrink-0"
              aria-label={tp("mining.actionsAria", { text: sentence.text })}
              data-testid={`mined-menu-${sentence.id}`}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit} data-testid="menu-edit">
              <Pencil />
              <T k="mining.edit" />
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void askAgain()} disabled={asking} data-testid="menu-retranslate">
              <Languages />
              <T k="mining.retranslate" />
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onAskDelete} data-testid="menu-delete">
              <Trash2 />
              <T k="mining.delete" />
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {clips.state.status === "error" && clips.state.id === sentence.id ? (
        <p role="alert" className="text-caption text-destructive">
          {clips.state.message}
        </p>
      ) : null}

      <ul className="flex flex-wrap gap-2" aria-label={tp("mining.targetsLabel")}>
        {sentence.targets.map((target) => (
          <li key={`${target.entSeq}:${target.spelling}`}>
            <button
              type="button"
              lang="ja"
              aria-label={tp("mining.targetChipAria", { word: target.spelling })}
              onClick={() => onFilterWord(target.entSeq)}
              className="rounded-full border border-border bg-secondary px-3 py-0.5 text-small text-secondary-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {target.spelling}
            </button>
          </li>
        ))}
      </ul>

      {sentence.source !== "" ? (
        <p className="text-caption text-muted-foreground">
          <T k="mining.source" params={{ source: sentence.source }} />
        </p>
      ) : null}

      <Translation
        id={sentence.id}
        translation={sentence.translation}
        whenMissing={
          <Button variant="outline" disabled={asking} onClick={() => void askAgain()} data-testid="ask-translation">
            <T k={asking ? "mining.retranslating" : "mining.retranslate"} />
          </Button>
        }
      />
      {failure ? (
        failure.code === "translation_not_assigned" ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-small text-destructive" data-testid="translation-not-assigned">
            <p>
              <T k="mining.translationNotAssigned" />
            </p>
            <Button asChild variant="outline">
              <Link to="/settings/ai">
                <T k="mining.openAiSettings" />
              </Link>
            </Button>
          </div>
        ) : (
          <p role="alert" className="text-small text-destructive">
            {failure.message}
          </p>
        )
      ) : null}
    </Card>
  );
}
