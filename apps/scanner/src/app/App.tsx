import type { ReactNode } from "react";

import type { Bridge } from "../ipc/bridge.ts";
import { OverlayView } from "../overlay/OverlayView.tsx";
import { PickerView } from "../picker/PickerView.tsx";
import { SettingsView } from "../settings/SettingsView.tsx";
import { BridgeProvider } from "./bridge.tsx";
import { SavedLanguage, SettingsViewProvider } from "./settingsView.tsx";
import { TrayLabelSync } from "./TrayLabelSync.tsx";

export type ViewName = "overlay" | "picker" | "settings";

/** Which window this is, from the `?view=` the Rust side opened it with. */
export function viewFromSearch(search: string): ViewName {
  const view = new URLSearchParams(search).get("view");
  return view === "overlay" || view === "picker" ? view : "settings";
}

function Screen({ view }: { view: ViewName }): ReactNode {
  switch (view) {
    case "overlay":
      // The overlay is made, hidden, when the Scanner starts, so it is the one window that is
      // always there to tell the tray its words in the saved language before any other opens.
      return (
        <>
          <TrayLabelSync />
          <OverlayView />
        </>
      );
    case "picker":
      return (
        <>
          <TrayLabelSync />
          <PickerView />
        </>
      );
    case "settings":
      return (
        <>
          <TrayLabelSync />
          <SettingsView />
        </>
      );
  }
}

export function App({ view, bridge }: { view: ViewName; bridge?: Bridge }) {
  return (
    <BridgeProvider bridge={bridge}>
      <SettingsViewProvider>
        <SavedLanguage>
          <Screen view={view} />
        </SavedLanguage>
      </SettingsViewProvider>
    </BridgeProvider>
  );
}
