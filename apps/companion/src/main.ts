// The userscript's entry point. Everything it does is in runtime.ts; this only hands it the
// manager's functions and the page.

import { SERVER_ORIGIN } from "./config.ts";
import { gmFrom } from "./gm.ts";
import { pageGmGlobals } from "./gmGlobals.ts";
import { startCompanion } from "./runtime.ts";
import type { WatchedWindow } from "./watcher.ts";

startCompanion({
  gm: gmFrom(pageGmGlobals()),
  win: window as Window & WatchedWindow,
  fetch: (input, init) => window.fetch(input, init),
  serverOrigin: SERVER_ORIGIN,
});
