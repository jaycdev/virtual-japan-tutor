import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_INTERVAL_MS, watchUrl, type WatchedWindow } from "./watcher.ts";

/** A window whose address the test moves, as the page's own code does. */
function fakeWindow(href: string) {
  const listeners = new Map<string, Set<() => void>>();
  const navigationListeners = new Map<string, Set<() => void>>();
  const on = (map: Map<string, Set<() => void>>) => ({
    addEventListener: (type: string, listener: () => void) => void map.set(type, (map.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: () => void) => void map.get(type)?.delete(listener),
  });
  const win = { location: { href }, ...on(listeners), navigation: on(navigationListeners) } satisfies WatchedWindow;
  return {
    win,
    /** The page moves without telling anyone: pushState from the page's own script. */
    goQuietly(next: string) {
      win.location.href = next;
    },
    fire(type: string) {
      listeners.get(type)?.forEach((l) => l());
    },
    fireNavigation(type: string) {
      navigationListeners.get(type)?.forEach((l) => l());
    },
    listenerCount: () => [...listeners.values(), ...navigationListeners.values()].reduce((n, set) => n + set.size, 0),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("watchUrl", () => {
  it("reports the address it starts at, at once", () => {
    const seen: string[] = [];
    const { win } = fakeWindow("https://marumori.io/dictionary/vocabulary/1");
    watchUrl(win, (href) => seen.push(href));
    expect(seen).toEqual(["https://marumori.io/dictionary/vocabulary/1"]);
  });

  it("notices a client-side navigation that nothing announced, on its next check", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/dictionary/vocabulary/1");
    watchUrl(page.win, (href) => seen.push(href));

    page.goQuietly("https://marumori.io/dictionary/vocabulary/2");
    expect(seen).toHaveLength(1);
    vi.advanceTimersByTime(WATCH_INTERVAL_MS);
    expect(seen).toEqual(["https://marumori.io/dictionary/vocabulary/1", "https://marumori.io/dictionary/vocabulary/2"]);
  });

  it("notices back and forward, the hash and the Navigation API without waiting", () => {
    for (const announce of [
      (p: ReturnType<typeof fakeWindow>) => p.fire("popstate"),
      (p: ReturnType<typeof fakeWindow>) => p.fire("hashchange"),
      (p: ReturnType<typeof fakeWindow>) => p.fireNavigation("navigatesuccess"),
    ]) {
      const seen: string[] = [];
      const page = fakeWindow("https://marumori.io/a");
      watchUrl(page.win, (href) => seen.push(href));
      page.goQuietly("https://marumori.io/b");
      announce(page);
      expect(seen).toEqual(["https://marumori.io/a", "https://marumori.io/b"]);
    }
  });

  it("reports an address once, however many checks see it", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/a");
    watchUrl(page.win, (href) => seen.push(href));
    page.goQuietly("https://marumori.io/b");
    page.fire("popstate");
    page.fire("popstate");
    vi.advanceTimersByTime(WATCH_INTERVAL_MS * 5);
    expect(seen).toEqual(["https://marumori.io/a", "https://marumori.io/b"]);
  });

  it("reports only where it ended when the address moved twice between checks", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/a");
    watchUrl(page.win, (href) => seen.push(href));
    page.goQuietly("https://marumori.io/b");
    page.goQuietly("https://marumori.io/c");
    vi.advanceTimersByTime(WATCH_INTERVAL_MS);
    expect(seen).toEqual(["https://marumori.io/a", "https://marumori.io/c"]);
  });

  it("reports a return to an earlier address", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/a");
    watchUrl(page.win, (href) => seen.push(href));
    for (const next of ["https://marumori.io/b", "https://marumori.io/a"]) {
      page.goQuietly(next);
      vi.advanceTimersByTime(WATCH_INTERVAL_MS);
    }
    expect(seen).toEqual(["https://marumori.io/a", "https://marumori.io/b", "https://marumori.io/a"]);
  });

  it("stops listening and checking when stopped", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/a");
    const stop = watchUrl(page.win, (href) => seen.push(href));
    expect(page.listenerCount()).toBeGreaterThan(0);
    stop();
    expect(page.listenerCount()).toBe(0);
    page.goQuietly("https://marumori.io/b");
    page.fire("popstate");
    vi.advanceTimersByTime(WATCH_INTERVAL_MS * 3);
    expect(seen).toEqual(["https://marumori.io/a"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("works in a browser with no Navigation API", () => {
    const seen: string[] = [];
    const page = fakeWindow("https://marumori.io/a");
    const { navigation: _unused, ...withoutNavigation } = page.win;
    const stop = watchUrl(withoutNavigation, (href) => seen.push(href));
    page.goQuietly("https://marumori.io/b");
    vi.advanceTimersByTime(WATCH_INTERVAL_MS);
    stop();
    expect(seen).toEqual(["https://marumori.io/a", "https://marumori.io/b"]);
  });
});
