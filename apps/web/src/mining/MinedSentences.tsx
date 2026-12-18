import type { ApiClient, MinedSentence } from "@vjt/api-client";
import {
  highlightTargets,
  useMinedSentences,
  useMinedSnapshot,
  useMinedVoiceClips,
  useReadAloudExclusion,
  useT,
  type ReadAloudAside,
  type ReadAloudPlayer,
  type SnapshotHost,
  type VoiceClips,
} from "@vjt/core";
import { Loader2, Square, Volume2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";

import { T } from "@/components/Text.tsx";
import { ErrorState, SkeletonLines } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { blobSnapshotHost, createVoiceClipPlayer } from "./media.ts";

/**
 * The Mined Sentences section of a Dictionary Entry (GLOSSARY: Mined Sentence,
 * issue #151): the sentences the Learner mined this word from, newest first.
 * Each shows its Snapshot as a thumbnail that opens larger, the sentence with
 * every occurrence of a Target Word's mined spelling highlighted, a play button
 * for the Voice Clip, the Source, and its translation, blurred until revealed.
 *
 * A word with none shows nothing at all, not an empty state. A few are shown
 * with "show more" for the rest and a link to the Mining Library filtered to
 * the word. Media are fetched only for what is shown or
 * played (`useMinedSnapshot`, `useMinedVoiceClips`). The Lookup does not show
 * this section.
 */
export function MinedSentences({
  client,
  entSeq,
  createPlayer = createVoiceClipPlayer,
  snapshotHost = blobSnapshotHost,
  readAloud,
}: {
  client: ApiClient;
  entSeq: number;
  /** The reader's Read Aloud, when this is shown in the reader: a Voice Clip and Read Aloud never play together. */
  readAloud?: ReadAloudAside;
  /** Overrides the Voice Clip player (tests; the app plays through an audio element). */
  createPlayer?: () => ReadAloudPlayer;
  snapshotHost?: SnapshotHost;
}) {
  const { state, showMore, reload } = useMinedSentences(client, entSeq);
  const clips = useMinedVoiceClips(client, createPlayer);
  useReadAloudExclusion(clips, readAloud);

  if (state.status === "loading") return <SkeletonLines lines={1} />;
  if (state.status === "error") {
    return (
      <ErrorState message={<T k="mining.loadFailed" params={{ message: state.message }} />} onRetry={reload} />
    );
  }
  if (state.sentences.length === 0) return null;

  return (
    <section aria-labelledby={`mined-sentences-${entSeq}`} data-testid="mined-sentences" className="flex flex-col gap-3">
      <h3
        id={`mined-sentences-${entSeq}`}
        className="text-caption font-semibold tracking-wide text-muted-foreground uppercase"
      >
        <T k="mining.sectionTitle" />
      </h3>
      <ul className="flex flex-col gap-4">
        {state.sentences.map((sentence) => (
          <li key={sentence.id} data-testid={`mined-sentence-${sentence.id}`}>
            <MinedSentenceCard client={client} sentence={sentence} clips={clips} snapshotHost={snapshotHost} />
          </li>
        ))}
      </ul>
      {state.moreError ? (
        <p role="alert" className="text-small text-destructive">
          <T k="mining.loadFailed" params={{ message: state.moreError }} />
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {state.remaining > 0 ? (
          <Button variant="outline" disabled={state.loadingMore} onClick={showMore}>
            <T k="mining.showMore" params={{ count: state.remaining }} />
          </Button>
        ) : null}
        <Link
          to={`/mining?word=${entSeq}`}
          className="text-small text-primary underline-offset-4 hover:underline focus-visible:underline"
        >
          <T k="mining.seeAll" />
        </Link>
      </div>
    </section>
  );
}

function MinedSentenceCard({
  client,
  sentence,
  clips,
  snapshotHost,
}: {
  client: ApiClient;
  sentence: MinedSentence;
  clips: VoiceClips;
  snapshotHost: SnapshotHost;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
      {sentence.hasSnapshot ? <Snapshot client={client} id={sentence.id} version={sentence.updatedAt} host={snapshotHost} /> : null}
      <div className="flex items-start gap-2">
        <HighlightedSentence sentence={sentence} />
        {sentence.hasVoiceClip ? <VoiceClipButton id={sentence.id} clips={clips} /> : null}
      </div>
      {clips.state.status === "error" && clips.state.id === sentence.id ? (
        <p role="alert" className="text-caption text-destructive">
          {clips.state.message}
        </p>
      ) : null}
      {sentence.source !== "" ? (
        <p className="text-caption text-muted-foreground">
          <T k="mining.source" params={{ source: sentence.source }} />
        </p>
      ) : null}
      <Translation id={sentence.id} translation={sentence.translation} />
    </div>
  );
}

/** The sentence with every occurrence of a Target Word's mined spelling marked. */
export function HighlightedSentence({ sentence }: { sentence: Pick<MinedSentence, "text" | "targets"> }) {
  const parts = highlightTargets(sentence.text, sentence.targets);
  return (
    <p lang="ja" className="min-w-0 flex-1 font-serif text-title-sm text-foreground">
      {parts.map((part, i) =>
        part.target ? (
          <mark key={i} className="rounded-xs bg-accent px-0.5 font-semibold text-accent-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}

export function VoiceClipButton({ id, clips }: { id: string; clips: VoiceClips }) {
  const { tp } = useT();
  const { state } = clips;
  const mine = state.status !== "idle" && state.id === id ? state.status : "idle";
  const active = mine === "loading" || mine === "playing";
  return (
    <Button
      variant="ghost"
      size="icon"
      className="-my-2 shrink-0"
      aria-label={tp(active ? "mining.voiceClipStop" : "mining.voiceClipPlay")}
      aria-busy={mine === "loading"}
      onClick={() => clips.toggle(id)}
    >
      {mine === "loading" ? (
        <Loader2 aria-hidden="true" className="animate-spin" />
      ) : mine === "playing" ? (
        <Square aria-hidden="true" />
      ) : (
        <Volume2 aria-hidden="true" />
      )}
    </Button>
  );
}

/**
 * The translation, blurred until the Learner reveals it the way a Sentence
 * Translation is (click or Enter on the row; again to hide). The reveal is this
 * sentence's alone and is not saved: it neither changes the reading setting nor
 * is a Weak Signal. Until the server has a translation there is nothing to hide.
 */
export function Translation({
  id,
  translation,
  whenMissing,
}: {
  id: string;
  translation: string | null;
  /** Shown beside "No translation yet" (the Mining Library offers to ask for one). */
  whenMissing?: ReactNode;
}) {
  const { tp } = useT();
  const [revealed, setRevealed] = useState(false);
  if (translation === null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-caption text-muted-foreground italic">
          <T k="mining.noTranslation" />
        </p>
        {whenMissing}
      </div>
    );
  }
  const blur = !revealed;
  const noteId = `mined-translation-hidden-${id}`;
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setRevealed(blur)}
        aria-label={tp("mining.translationAria")}
        aria-describedby={blur ? noteId : undefined}
        className="block min-w-0 rounded-sm text-left text-small text-muted-foreground italic hover:text-foreground"
      >
        <span lang="en" className={cn(blur && "blur-xs select-none")}>
          {translation}
        </span>
      </button>
      {blur ? (
        <p id={noteId} className="text-caption text-muted-foreground">
          <T k="reader.translationHiddenNote" />
        </p>
      ) : null}
    </div>
  );
}

export function Snapshot({
  client,
  id,
  version,
  host,
}: {
  client: ApiClient;
  id: string;
  version: string;
  host: SnapshotHost;
}) {
  const { tp } = useT();
  const { state, reload } = useMinedSnapshot(client, id, host, version);
  const [open, setOpen] = useState(false);

  if (state.status === "loading") return <Skeleton aria-busy="true" className="h-20 w-36" />;
  if (state.status === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-caption text-destructive">
        <span>
          <T k="mining.snapshotFailed" />
        </span>
        <Button variant="outline" onClick={reload}>
          <T k="common.retry" />
        </Button>
      </div>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-label={tp("mining.snapshotEnlargeAria")}
        onClick={() => setOpen(true)}
        className="block h-20 w-36 overflow-hidden rounded-md border border-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <img src={state.url} alt={tp("mining.snapshotAlt")} className="size-full object-cover" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined} className="max-w-[calc(100%-2rem)] sm:max-w-4xl">
          <DialogTitle className="sr-only">{tp("mining.snapshotAlt")}</DialogTitle>
          <img
            src={state.url}
            alt={tp("mining.snapshotAlt")}
            className="max-h-[75dvh] w-full rounded-md object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
