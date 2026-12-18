import { useT } from "@vjt/core";
import { useEffect } from "react";

import { useBridge } from "./bridge.tsx";

/**
 * Tells Rust the tray menu's words in the Interface Language. The tray is native, so it cannot
 * read the string table itself; whichever window is open sends them, and again when the
 * language changes.
 */
export function TrayLabelSync() {
  const { commands } = useBridge();
  const { tp, language } = useT();
  useEffect(() => {
    void commands
      .setTrayLabels({
        tooltip: tp("scanner.trayTooltip"),
        tooltipPaused: tp("scanner.trayTooltipPaused"),
        tooltipNoDevice: tp("scanner.trayTooltipNoDevice"),
        settings: tp("scanner.traySettings"),
        lastCapture: tp("scanner.trayLastCapture"),
        pauseAudio: tp("scanner.trayPauseAudio"),
        resumeAudio: tp("scanner.trayResumeAudio"),
        quit: tp("scanner.trayQuit"),
      })
      .catch(() => undefined);
    // `tp` is new for each language, which is the only time the words change.
  }, [commands, tp, language]);
  return null;
}
