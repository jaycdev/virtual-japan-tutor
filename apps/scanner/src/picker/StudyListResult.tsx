// What came of adding the saved sentence's Target Words to a MaruMori Study List (ADR 0018),
// shown with the "Saved" message. All added is a short line, and the picker puts itself away as
// usual. A word that is not on the list is shown with a button that opens it on MaruMori in the
// browser, so the Learner can add it by hand; the picker then stays until they close it. The
// list's title is the Learner's own and is shown as typed.

import { pluralEn, useT } from "@vjt/core";
import { useState } from "react";

import { useBridge } from "../app/bridge.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Button, Notice } from "../components/ui.tsx";
import type { Addition } from "./studyList.ts";

export function StudyListResult({ addition }: { addition: Addition }) {
  const { t, tp, language } = useT();
  const { commands } = useBridge();
  const [openFailed, setOpenFailed] = useState(false);

  if (addition.status === "idle") return null;
  if (addition.status === "adding") {
    return (
      <Notice role="status" data-testid="study-list-adding">
        <TableText segments={t("scanner.pickerStudyListAdding", { list: addition.listTitle })} />
      </Notice>
    );
  }

  const { listTitle, added, problems, callFailed } = addition;
  const open = (url: string) => {
    setOpenFailed(false);
    commands.openMarumoriUrl(url).catch(() => setOpenFailed(true));
  };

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
          <p>
            <TableText segments={t(callFailed ? "scanner.pickerStudyListCallFailed" : "scanner.pickerStudyListProblems", { list: listTitle })} />
          </p>
          <ul className="mt-2 flex flex-col gap-2">
            {problems.map((problem) => (
              <li key={`${problem.entSeq}:${problem.spelling}`} className="flex flex-wrap items-center gap-3">
                <span lang="ja" className="text-body font-semibold">
                  {problem.spelling}
                </span>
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
        </Notice>
      ) : null}
    </div>
  );
}
