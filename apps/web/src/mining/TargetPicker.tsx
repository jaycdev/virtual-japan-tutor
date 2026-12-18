import type { ApiClient, MinedSentenceTarget, MiningSentence } from "@vjt/api-client";
import {
  MAX_TARGET_WORDS,
  canPick,
  isPicked,
  sentenceSegments,
  showsFurigana,
  togglePick,
  useMiningTokens,
  useT,
  withoutTarget,
} from "@vjt/core";
import { X } from "lucide-react";
import { Fragment } from "react";

import { T } from "@/components/Text.tsx";
import { SkeletonLines } from "@/components/states";
import { cn } from "@/lib/utils";
import { furiganaSizeClass } from "../reader/StoryText.tsx";
import "../reader/reader.css";

/**
 * Picking Target Words (GLOSSARY: Target Word, issue #151): the sentence the
 * Learner typed or is editing, split into words by the server the way a Story
 * sentence is (POST /mining/tokenize, again when the text rests), drawn with the
 * reader's furigana. A word that links to a dictionary entry is a toggle: a click
 * picks it, with its entry and the spelling as it stands in the sentence, and a
 * second click lets it go. Words the dictionary does not know (punctuation,
 * particles) are plain text. Below the sentence the picked words are chips that
 * can be taken back, including any whose spelling the edited text no longer holds.
 */
export function TargetPicker({
  client,
  text,
  targets,
  onChange,
}: {
  client: ApiClient;
  text: string;
  targets: MinedSentenceTarget[];
  onChange: (targets: MinedSentenceTarget[]) => void;
}) {
  const tokens = useMiningTokens(client, text);
  return (
    <div className="flex flex-col gap-3" data-testid="target-picker">
      {tokens.status === "idle" ? null : tokens.status === "loading" ? (
        <div className="flex flex-col gap-2">
          <SkeletonLines lines={1} />
          <p className="text-caption text-muted-foreground">
            <T k="mining.pickLoading" />
          </p>
        </div>
      ) : tokens.status === "error" ? (
        <p role="alert" className="text-small text-destructive">
          <T k="mining.pickFailed" params={{ message: tokens.message }} />
        </p>
      ) : (
        <>
          <p className="text-caption text-muted-foreground">
            <T k="mining.pickHint" />
          </p>
          <PickableSentence
            sentence={tokens.sentence}
            targets={targets}
            onPick={(token) => onChange(togglePick(targets, token))}
            atLimit={targets.length >= MAX_TARGET_WORDS}
          />
        </>
      )}
      <TargetChips targets={targets} onRemove={(target) => onChange(withoutTarget(targets, target))} />
    </div>
  );
}

function PickableSentence({
  sentence,
  targets,
  onPick,
  atLimit,
}: {
  sentence: MiningSentence;
  targets: MinedSentenceTarget[];
  onPick: (token: MiningSentence["tokens"][number]) => void;
  atLimit: boolean;
}) {
  // The same pieces a Story sentence is drawn from: its tokens, and the characters between them.
  const segments = sentenceSegments({ ja: sentence.ja, en: "", tokens: sentence.tokens, grammarSpans: [], phrases: [] });
  return (
    <p lang="ja" className="story-text font-serif text-title-sm leading-loose text-foreground" data-testid="pick-sentence">
      {segments.map((segment) => {
        if (segment.kind === "gap") return <Fragment key={segment.key}>{segment.text}</Fragment>;
        const { token } = segment;
        const ruby = showsFurigana(token) ? (
          <ruby>
            {token.surface}
            <rt className={cn("text-furigana", furiganaSizeClass("M"))}>{token.reading}</rt>
          </ruby>
        ) : (
          token.surface
        );
        if (!canPick(token)) return <span key={segment.index}>{ruby}</span>;
        const picked = isPicked(targets, token);
        return (
          <button
            key={segment.index}
            type="button"
            aria-pressed={picked}
            // The name is the surface alone: the reading in <rt> would otherwise be read with it.
            aria-label={token.surface}
            disabled={atLimit && !picked}
            onClick={() => onPick(token)}
            className={cn(
              "rounded-xs px-0.5 align-baseline outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
              picked
                ? "bg-accent font-semibold text-accent-foreground"
                : "underline decoration-lookup-mark decoration-dotted decoration-1 underline-offset-[0.25em] hover:bg-accent/60",
            )}
          >
            {ruby}
          </button>
        );
      })}
    </p>
  );
}

function TargetChips({
  targets,
  onRemove,
}: {
  targets: MinedSentenceTarget[];
  onRemove: (target: MinedSentenceTarget) => void;
}) {
  const { tp } = useT();
  if (targets.length === 0) {
    return (
      <p className="text-caption text-muted-foreground" data-testid="target-chips">
        <T k="mining.noTargets" />
      </p>
    );
  }
  return (
    <ul className="flex flex-wrap gap-2" aria-label={tp("mining.targetsLabel")} data-testid="target-chips">
      {targets.map((target) => (
        <li
          key={`${target.entSeq}:${target.spelling}`}
          className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary py-0.5 pr-1 pl-3 text-small text-secondary-foreground"
        >
          <span lang="ja">{target.spelling}</span>
          <button
            type="button"
            aria-label={tp("mining.removeTargetAria", { word: target.spelling })}
            onClick={() => onRemove(target)}
            className="rounded-full p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
