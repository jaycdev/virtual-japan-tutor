// The saved settings, shared by a window's screens, kept fresh when another window saves.

import { InterfaceLanguageProvider, parseInterfaceLanguage, type InterfaceLanguage } from "@vjt/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { EVENTS } from "../ipc/bridge.ts";
import type { SettingsView } from "../ipc/types.ts";
import { useBridge } from "./bridge.tsx";

export type SettingsViewState = { status: "loading" } | { status: "ready"; view: SettingsView };

const SettingsViewContext = createContext<SettingsViewState>({ status: "loading" });

export function SettingsViewProvider({ children }: { children: ReactNode }) {
  const { bridge, commands } = useBridge();
  const [state, setState] = useState<SettingsViewState>({ status: "loading" });

  useEffect(() => {
    let live = true;
    commands
      .getSettings()
      .then((view) => {
        if (live) setState((current) => (current.status === "ready" ? current : { status: "ready", view }));
      })
      .catch(() => undefined);
    const unlisten = bridge.listen<SettingsView>(EVENTS.settingsChanged, (view) => {
      if (live) setState({ status: "ready", view });
    });
    return () => {
      live = false;
      void unlisten.then((stop) => stop());
    };
  }, [bridge, commands]);

  return <SettingsViewContext.Provider value={state}>{children}</SettingsViewContext.Provider>;
}

export function useSettingsView(): SettingsViewState {
  return useContext(SettingsViewContext);
}

/** The Interface Language the saved settings name; English until they have loaded. */
export function useSavedLanguage(): InterfaceLanguage {
  const state = useSettingsView();
  return state.status === "ready" ? parseInterfaceLanguage(state.view.settings.interfaceLanguage) : "en";
}

/** Puts the saved Interface Language under every `<T>` and `useT()` in the tree. */
export function SavedLanguage({ children }: { children: ReactNode }) {
  const language = useSavedLanguage();
  const setLanguage = useCallback(() => undefined, []);
  const value = useMemo(() => ({ language, setLanguage }), [language, setLanguage]);
  return (
    <InterfaceLanguageProvider language={value.language} setLanguage={value.setLanguage}>
      {children}
    </InterfaceLanguageProvider>
  );
}
