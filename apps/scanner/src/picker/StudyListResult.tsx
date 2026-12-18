// What came of adding a saved sentence's Target Words to a MaruMori Study List (ADR 0018). For
// the sentence just saved it is shown with the "Saved" message: all added is a short line and the
// picker puts itself away as usual. A word that is not on the list is shown with a button that
// opens it on MaruMori in the browser, so the Learner can add it by hand; the picker then stays
// until they close it. When a new capture has replaced the editor before the answer came, what
// is left to read is shown above the new capture as a compact notice until it is dismissed. The
// list's title is the Learner's own and is shown as typed.

import { pluralEn, useT, type StringKey } from "@vjt/core";
import { useState } from "react";

import { useBridge } from "../app/bridge.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Button, Notice } from "../components/ui.tsx";
import type { Addition, AdditionEntry, AdditionSummary } from "./studyList.ts";

type Done = Extract<Addition, { status: "done" }>;

/** The words that are not on the list, why, and a button to open each on MaruMori. */
function ProblemList({ done, heading }: { done: Done; heading: StringKey }) {
  const { t, tp } = useT();
  const { commands } = useBridge();
  const [openFailed, setOpenFailed] = useState(false);
  const open = (url: string) => {
    setOpenFailed(false);
    commands.openMarumoriUrl(url).catch(() => setOpenFailed(true));
  };
  return (
    <>
      <p>
        <TableText segments={t(heading, { list: done.listTitle })} />
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {done.problems.map((problem) => (
          <li key={`${problem.entSeq}:${problem.spelling}`} className="flex flex-wrap items-center gap-3">
            <span lang="ja" className="text-body font-semibold">
              {problem.spelling}
            </span>
            {problem.maybeAdded ? (
              <span className="text-muted-foreground">
                <T k="scanner.pickerStudyListMaybeAdded" />
              </span>
            ) : null}
            <Button
              variant="outline"
              onClick={() => open(problem.marumoriUrl)}
              aria-label={tp("scanner.pickerStudyListOpenAria", { word: problem.spelling })}
            >
              <T k="scanner.pickerStudyListOpen" />
            </Button>
          </li>
        ))}
      </ul>
      {openFailed ? (
        <p role="status" className="mt-2 text-destructive">
          <T k="scanner.pickerStudyListOpenFailed" />
        </p>
      ) : null}
    </>
  );
}

/** What to say above the words, by why they are not on the list. */
function headingFor(summary: AdditionSummary): StringKey {
  if (!summary.callFailed) return "scanner.pickerStudyListProblems";
  switch (summary.failure) {
    case "refused":
      return "scanner.pickerStudyListRefusedAdd";
    case "keyUnreadable":
      return "scanner.pickerStudyListKeyUnreadableAdd";
    default:
      return "scanner.pickerStudyListCallFailed";
  }
}

export function StudyListResult({ addition }: { addition: Addition }) {
  const { t, language } = useT();

  if (addition.status === "idle") return null;
  if (addition.status === "adding") {
    return (
      <Notice role="status" data-testid="study-list-adding">
        <TableText segments={t("scanner.pickerStudyListAdding", { list: addition.listTitle })} />
      </Notice>
    );
  }

  const { listTitle, added, problems } = addition;
  return (
    <div className="flex flex-col gap-2" data-testid="study-list-result">
      {added > 0 ? (
        <Notice tone="success" role="status" data-testid="study-list-added">
          <TableText
            segments={t("scanner.pickerStudyListAdded", {
              count: added,
              plural: pluralEn(language, added),
              list: listTitle,
            })}
          />
        </Notice>
      ) : null}
      {problems.length > 0 ? (
        <Notice tone="warning" role="alert" data-testid="study-list-problems">
          <ProblemList done={addition} heading={headingFor(addition)} />
        </Notice>
      ) : null}
    </div>
  );
}

/**
 * Words added for sentences before the one on screen that still need the Learner: a call still
 * running, or words that are not on the list. Each stays until dismissed; one that ended well
 * is gone by itself.
 */
export function EarlierAdditions({ entries, onDismiss }: { entries: AdditionEntry[]; onDismiss(id: number): void }) {
  const { t } = useT();
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="study-list-earlier">
      {entries.map((entry) =>
        entry.state.status === "adding" ? (
          <Notice key={entry.id} role="status" data-testid="study-list-earlier-adding">
            <TableText segments={t("scanner.pickerStudyListEarlierAdding", { list: entry.state.listTitle })} />
          </Notice>
        ) : entry.state.status === "done" ? (
          <Notice key={entry.id} tone="warning" role="alert" data-testid="study-list-earlier-problems">
            <p className="mb-2 font-semibold">
              <TableText segments={t("scanner.pickerStudyListEarlier", { sentence: entry.sentence })} />
            </p>
            <ProblemList done={entry.state} heading={headingFor(entry.state)} />
            <div className="mt-2">
              <Button variant="outline" onClick={() => onDismiss(entry.id)}>
                <T k="scanner.pickerStudyListDismiss" />
              </Button>
            </div>
          </Notice>
        ) : null,
      )}
    </div>
  );
}
