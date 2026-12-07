import type { KeyValueStore } from "@vjt/core";

import { appSecureStore } from "./secureStore.ts";

/**
 * The app's key-value store for small per-device values (the first-run flag,
 * the Read Aloud speed): the app has no plain store, and the secure store is
 * fine for a non-secret. The mobile counterpart of web's `localKeyValueStore`.
 */
export const secureKeyValueStore: KeyValueStore = {
  getItem: (key) => appSecureStore.getItemAsync(key),
  setItem: async (key, value) => {
    await appSecureStore.setItemAsync(key, value);
  },
};
