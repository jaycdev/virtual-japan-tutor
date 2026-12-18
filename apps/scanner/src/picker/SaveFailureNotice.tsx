import { errorMessage, useT } from "@vjt/core";
import type { ReactNode } from "react";

import { useBridge } from "../app/bridge.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Button, Notice } from "../components/ui.tsx";
import type { SaveFailure } from "./saveState.ts";

/**
 * Why the save did not go through, in the Interface Language. A refusal from the server shows
 * its code's line (too many Target Words, a Snapshot over the limit, ...); a failure of the
 * Scanner's own setup or connection says what to fix and opens the settings.
 */
export function SaveFailureNotice({ failure }: { failure: SaveFailure }) {
  const { t, language } = useT();
  const { commands } = useBridge();

  let text: ReactNode;
  let fixInSettings = true;
  switch (failure.kind) {
    case "notConfigured":
    case "noToken":
      text = <T k="scanner.pickerSaveNeedsSetup" />;
      break;
    case "tokenUnreadable":
      text = <TableText segments={t("scanner.tokenUnreadable", { message: failure.message })} />;
      break;
    case "unauthorized":
      text = <T k="scanner.pickerSaveUnauthorized" />;
      break;
    case "forbidden":
      text = <T k="scanner.testForbidden" />;
      break;
    case "unreachable":
      text = <T k="scanner.pickerSaveUnreachable" />;
      break;
    case "rejected":
      fixInSettings = false;
      text = (
        <TableText
          segments={t("scanner.pickerSaveFailed", { message: errorMessage(language, failure.code, failure.message) })}
        />
      );
      break;
  }

  return (
    <Notice tone="warning" role="alert" data-testid="save-failure">
      <div className="flex flex-col items-start gap-2">
        <span>{text}</span>
        {fixInSettings ? (
          <Button variant="outline" onClick={() => void commands.openSettings()}>
            <T k="scanner.pickerOpenSettings" />
          </Button>
        ) : null}
      </div>
    </Notice>
  );
}
