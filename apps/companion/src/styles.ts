// The Companion's colours and base look, in one place, shared by the panel and the token dialog.
//
// They are CSS custom properties built from the browser's system colours, which follow
// `color-scheme` (light or dark, set from MaruMori's own theme by `data-theme` on the host).
// Only system colours that every Chrome and Firefox tab resolves are used: AccentColor is not
// one of them in ordinary tabs, so the accent is LinkText (blue in both schemes) and the
// highlight is Highlight. Browsers that know color-mix tint them over whatever MaruMori's page
// has behind the panel; the plain values before it are what the others get. No colour is
// written out as a number, so the colour lint holds.

export const THEME_STYLE = `
  :host {
    color-scheme: light; font: inherit;
    --vjt-fg: CanvasText;
    --vjt-muted: GrayText;
    --vjt-surface: transparent;
    --vjt-border: GrayText;
    --vjt-accent: LinkText;
    --vjt-focus: LinkText;
    --vjt-mark: Highlight;
    --vjt-danger: red;
    --vjt-overlay: Canvas;
    --vjt-dialog: Canvas;
  }
  @supports (color: color-mix(in srgb, red, blue)) {
    :host {
      --vjt-muted: color-mix(in srgb, CanvasText 62%, transparent);
      --vjt-surface: color-mix(in srgb, CanvasText 5%, transparent);
      --vjt-border: color-mix(in srgb, CanvasText 22%, transparent);
      --vjt-mark: color-mix(in srgb, Highlight 75%, transparent);
      --vjt-danger: color-mix(in srgb, red 78%, CanvasText);
      --vjt-overlay: color-mix(in srgb, Canvas 86%, transparent);
    }
  }
  :host([data-theme="dark"]) { color-scheme: dark; }
  * { box-sizing: border-box; }
  button, a.link {
    font: inherit; color: inherit; background: none; border: 1px solid transparent; border-radius: 6px;
    padding: 2px 8px; cursor: pointer; text-decoration: none;
  }
  button:hover:not(:disabled), a.link:hover { background: var(--vjt-surface); border-color: var(--vjt-border); }
  button:focus-visible, a.link:focus-visible, input:focus-visible {
    outline: 2px solid var(--vjt-focus); outline-offset: 2px;
  }
  button:disabled { opacity: 0.4; cursor: default; }
  a.link, button.link { color: var(--vjt-accent); text-decoration: underline; }
  .danger { color: var(--vjt-danger); }
  .quiet { margin: 0; color: var(--vjt-muted); font-size: 0.875rem; }
  .error { margin: 0; color: var(--vjt-danger); font-size: 0.8125rem; }
`;
