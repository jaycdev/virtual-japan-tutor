import type { KeyValueStore } from "@vjt/core";

import { appSecureStore } from "../secureStore.ts";

/**
 * Per-device storage for the Read Aloud playback speed (issue #143), the same
 * place the Story text size and first-run flag live: the app has no plain
 * key-value store, and the secure store is fine for a non-secret.
 */
export const readAloudStorage: KeyValueStore = {
  getItem: (key) => appSecureStore.getItemAsync(key),
  setItem: async (key, value) => {
    await appSecureStore.setItemAsync(key, value);
  },
};
