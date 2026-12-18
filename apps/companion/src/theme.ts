// MaruMori's light or dark theme, which the panel follows. The site marks dark mode with a
// class on <html> ("dark-theme"); light mode has none. The class changes live when the
// Learner switches theme, so it is watched, not read once.

export type Theme = "light" | "dark";

/** The class MaruMori puts on <html> in dark mode. */
export const DARK_THEME_CLASS = "dark-theme";

export function themeOf(doc: Document): Theme {
  return doc.documentElement.classList.contains(DARK_THEME_CLASS) ? "dark" : "light";
}

/** Calls `onChange` with the new theme each time it changes. Returns a function that stops. */
export function watchTheme(doc: Document, onChange: (theme: Theme) => void): () => void {
  let last = themeOf(doc);
  const observer = new MutationObserver(() => {
    const now = themeOf(doc);
    if (now === last) return;
    last = now;
    onChange(now);
  });
  observer.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
