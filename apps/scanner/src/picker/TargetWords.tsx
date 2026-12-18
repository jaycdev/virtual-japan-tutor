// Picking Target Words (GLOSSARY: Target Word): the sentence split into words by the server
// (`useMiningTokens`, again whenever the text rests), each word with a dictionary entry a
// button that picks it, and the picked words below as chips that can be taken back. The same
// behaviour as the web app's TargetPicker (apps/web/src/mining/TargetPicker.tsx), drawn with
// the Scanner's own controls.

import type { ApiClient, MinedSentenceTarget, MiningSentence } from "@vjt/api-client";
import {
  MAX_TARGET_WORDS,
  canPick,
  isPicked,
  sentenceSegments,
  showsFurigana,
  togglePick,
  translatePlain,
  useMiningTokens,
  useT,
  withoutTarget,
} from "@vjt/core";
import { Fragment } from "react";

import { T } from "../components/Text.tsx";
import { Note } from "../components/ui.tsx";

export interface TargetWordsProps {
  client: ApiClient;
  /** The sentence to split; empty when there is nothing to split (no text, or too long). */
  text: string;
  targets: MinedSentenceTarget[];
  onChange(targets: MinedSentenceTarget[]): void;
}

export function TargetWords({ client, text, targets, onChange }: TargetWordsProps) {
  const { language } = useT();
  const tokens = useMiningTokens(client, text);
  const atLimit = targets.length >= MAX_TARGET_WORDS;
  return (
    <div className="flex flex-col gap-3" data-testid="target-words">
      {tokens.status === "idle" ? (
        <Note>
          <T k="scanner.pickerWordsIdle" />
        </Note>
      ) : tokens.status === "loading" ? (
        <Note>
          <T k="mining.pickLoading" />
        </Note>
      ) : tokens.status === "error" ? (
        <p role="alert" className="text-small text-destructive">
          <T k="mining.pickFailed" params={{ message: tokens.message }} />
        </p>
      ) : (
        <>
          <Note>
            <T k="mining.pickHint" />
          </Note>
          <PickableSentence
            sentence={tokens.sentence}
            targets={targets}
            atLimit={atLimit}
            onPick={(token) => onChange(togglePick(targets, token))}
          />
        </>
      )}
      {atLimit ? <Note>{translatePlain(language, "errors.too_many_targets")}</Note> : null}
      <TargetChips targets={targets} onRemove={(target) => onChange(withoutTarget(targets, target))} />
    </div>
  );
}

function PickableSentence({
  sentence,
  targets,
  atLimit,
  onPick,
}: {
  sentence: MiningSentence;
  targets: MinedSentenceTarget[];
  atLimit: boolean;
  onPick(token: MiningSentence["tokens"][number]): void;
}) {
  // The same pieces a Story sentence is drawn from: its tokens, and the characters between them.
  const segments = sentenceSegments({ ja: sentence.ja, en: "", tokens: sentence.tokens, grammarSpans: [], phrases: [] });
  return (
    <p lang="ja" className="text-title-sm leading-loose text-foreground" data-testid="pick-sentence">
      {segments.map((segment) => {
        if (segment.kind === "gap") return <Fragment key={segment.key}>{segment.text}</Fragment>;
        const { token } = segment;
        const word = showsFurigana(token) ? (
          <ruby className="ui-ruby">
            {token.surface}
            <rt aria-hidden="true" className="text-furigana-m text-furigana">
              {token.reading}
            </rt>
          </ruby>
        ) : (
          token.surface
        );
        // Punctuation, particles and anything the dictionary does not know cannot be picked.
        if (!canPick(token)) return <span key={segment.index}>{word}</span>;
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
            className={`rounded-xs px-0.5 align-baseline outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 ${
              picked
                ? "bg-accent font-semibold text-accent-foreground"
                : "underline decoration-lookup-mark decoration-dotted decoration-1 underline-offset-[0.25em] hover:bg-accent"
            }`}
          >
            {word}
          </button>
        );
      })}
    </p>
  );
}

function TargetChips({ targets, onRemove }: { targets: MinedSentenceTarget[]; onRemove(target: MinedSentenceTarget): void }) {
  const { tp } = useT();
  if (targets.length === 0) {
    return (
      <p className="text-small text-muted-foreground" data-testid="target-chips">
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
            className="min-h-6 min-w-6 rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden="true">×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
