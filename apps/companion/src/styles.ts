// The Companion's look, in one place, shared by the panel and the token dialog.
//
// It is built to look like part of MaruMori, so it reads MaruMori's own theme variables
// (--card-bg, --dark-gray, --vocabulary, ...), which the site redefines for its dark theme:
// the panel follows the theme by itself, with nothing here to switch. Custom properties
// inherit into the shadow root, so they are used directly. Each one is read once, here, into a
// `--vjt-*` name with a fallback for the day MaruMori renames it. The fallbacks are the
// browser's system colours (which follow `color-scheme`) and mixes of them: no colour is
// written out as a number, so the colour lint holds. The font is the page's own.

export const BASE_STYLE = `
  :host {
    font: inherit;
    --vjt-card: var(--card-bg, color-mix(in srgb, CanvasText 6%, Canvas));
    --vjt-input: var(--input-bg, Canvas);
    --vjt-modal: var(--modal-bg, Canvas);
    --vjt-backdrop: var(--modal-background, color-mix(in srgb, CanvasText 50%, transparent));
    --vjt-title: var(--dark-gray, CanvasText);
    --vjt-text: var(--medium-gray, GrayText);
    --vjt-accent: var(--vocabulary, var(--blue, LinkText));
    --vjt-accent-soft: var(--blue-transparent, color-mix(in srgb, LinkText 12%, transparent));
    --vjt-accent-soft-hover: var(--blue-transparent-hover, color-mix(in srgb, LinkText 20%, transparent));
    --vjt-gradient: var(--blue-gradient, linear-gradient(90deg, LinkText, color-mix(in srgb, LinkText 60%, Canvas)));
    --vjt-red: var(--red, color-mix(in srgb, red 78%, CanvasText));
    --vjt-red-soft: var(--red-transparent, color-mix(in srgb, red 12%, transparent));
    --vjt-red-soft-hover: var(--red-transparent-hover, color-mix(in srgb, red 20%, transparent));
    --vjt-error: var(--error, color-mix(in srgb, red 78%, CanvasText));
    --vjt-purple: var(--purple-desat, color-mix(in srgb, purple 70%, CanvasText));
    --vjt-purple-soft: var(--purple-transparent, color-mix(in srgb, purple 14%, transparent));
    --vjt-white: var(--always-white, white);
    --vjt-skeleton: var(--light-gray, color-mix(in srgb, CanvasText 12%, transparent));
    --vjt-button: var(--lighter-gray, color-mix(in srgb, CanvasText 8%, Canvas));
    --vjt-xs: var(--text-xs, 0.75rem);
    --vjt-sm: var(--text-sm, 0.875rem);
    --vjt-base: var(--text-base, 1rem);
    --vjt-lg: var(--text-lg, 1.125rem);
    --vjt-xl: var(--text-xl, 1.25rem);
    --vjt-2xl: var(--text-2xl, 1.5rem);
    --vjt-transition: var(--transition, all 0.3s cubic-bezier(0.4, 0, 0.2, 1));
  }
  * { box-sizing: border-box; }
  button, a { font: inherit; }
  button { margin: 0; padding: 0; color: inherit; background: none; border: 0; cursor: pointer; }
  button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid var(--vjt-accent); outline-offset: 2px; }
  button:disabled { opacity: 0.4; cursor: default; }
  svg { display: block; width: 100%; height: 100%; }
  .spin { transform-origin: 12px 12px; animation: vjt-spin 0.8s linear infinite; }
  @keyframes vjt-spin { to { transform: rotate(360deg); } }
  /* A small round button (the pager, the lightbox's close). */
  .round {
    display: inline-flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px; padding: 6px;
    border-radius: 50%; color: var(--vjt-accent); background: var(--vjt-accent-soft); transition: var(--vjt-transition);
  }
  .round:hover:not(:disabled) { background: var(--vjt-accent-soft-hover); }
  /* A small pill: a link, a button, or a label. */
  .pill {
    display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 16px; vertical-align: middle;
    font-size: var(--vjt-sm); font-weight: 500; line-height: 1.4; text-decoration: none; transition: var(--vjt-transition);
  }
  .pill.blue { color: var(--vjt-accent); background: var(--vjt-accent-soft); }
  .pill.blue:hover { background: var(--vjt-accent-soft-hover); }
  .pill.red { color: var(--vjt-red); background: var(--vjt-red-soft); }
  .pill.red:hover:not(:disabled) { background: var(--vjt-red-soft-hover); }
  .pill.solid { color: var(--vjt-white); background: var(--vjt-error); }
  .pill.solid:hover:not(:disabled) { filter: brightness(1.1); }
  .pill.purple { color: var(--vjt-purple); background: var(--vjt-purple-soft); }
  .pill.plain { color: var(--vjt-text); }
  .pill.plain:hover:not(:disabled) { color: var(--vjt-title); background: var(--vjt-accent-soft); }
  .quiet { margin: 0; color: var(--vjt-text); font-size: var(--vjt-sm); }
  .quiet .pill, .error .pill { margin-inline-start: 8px; }
  .error { margin: 0; color: var(--vjt-error); font-size: var(--vjt-sm); }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
`;
