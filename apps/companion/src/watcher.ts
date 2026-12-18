// Knowing when the address changes. MaruMori is a single-page app: moving from one word to
// the next never loads a page, so the Companion cannot run once at load and be done.
//
// The page changes the address with history.pushState and replaceState, and a userscript
// cannot rely on seeing those calls: in the manager's sandbox the page's own calls do not go
// through anything the script patches. So it listens for what does reach it (back and
// forward, the hash, the browser's Navigation API where there is one) and also checks the
// address on a short timer, which is the one thing that always works. A check is a string
// comparison.

/** The part of `window` the watcher uses. */
export interface WatchedWindow {
  location: { href: string };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  /** The Navigation API, in the browsers that have it. */
  navigation?: {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
  };
}

export const WATCH_INTERVAL_MS = 400;

/**
 * Calls `onChange` with the current address now, and again with each new one. Returns a
 * function that stops watching. An address that changes twice between two checks is
 * reported once, as the address it ended on.
 */
export function watchUrl(win: WatchedWindow, onChange: (href: string) => void, intervalMs = WATCH_INTERVAL_MS): () => void {
  let last = win.location.href;
  const check = () => {
    const now = win.location.href;
    if (now === last) return;
    last = now;
    onChange(now);
  };

  win.addEventListener("popstate", check);
  win.addEventListener("hashchange", check);
  win.navigation?.addEventListener("navigatesuccess", check);
  const timer = setInterval(check, intervalMs);

  onChange(last);

  return () => {
    clearInterval(timer);
    win.removeEventListener("popstate", check);
    win.removeEventListener("hashchange", check);
    win.navigation?.removeEventListener("navigatesuccess", check);
  };
}
