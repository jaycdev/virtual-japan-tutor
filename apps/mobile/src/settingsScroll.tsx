import { createContext, useContext } from "react";

/**
 * What a Settings section can ask of the screen it sits in: the sections share
 * one ScrollView (app/settings/[section].tsx), and one that adds something at
 * the top while the Learner pressed a button at the bottom brings the top back
 * into view. Outside the screen (a test) there is no provider and asking does nothing.
 */
export interface SettingsScroll {
  scrollToTop(): void;
}

export const SettingsScrollContext = createContext<SettingsScroll | null>(null);

export function useSettingsScroll(): SettingsScroll | null {
  return useContext(SettingsScrollContext);
}
