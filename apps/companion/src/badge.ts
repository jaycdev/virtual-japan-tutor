// The one visible thing the Companion shows for now: a small line in a corner of MaruMori's
// page. Part 2 replaces it with the panel under a word's header; the seam is `Badge`, which
// the runtime draws through and nothing else touches.
//
// It lives in a shadow root, so MaruMori's styles cannot reach it and its own cannot leak out
// (the page's class names are hashed and change with every deploy, so nothing here selects
// by them). Its colours are the browser's system colours, which follow light and dark.

export interface BadgeContent {
  text: string;
  /** Makes the badge a button, for the states the Learner can fix (no token, refused token). */
  onClick?: () => void;
}

export interface Badge {
  show(content: BadgeContent): void;
  hide(): void;
}

/** The element the badge lives in, found by this id. */
export const BADGE_ID = "vjt-companion-badge";

const STYLE = `
  :host { all: initial; position: fixed; right: 12px; bottom: 12px; z-index: 2147483647; color-scheme: light dark; }
  .badge {
    display: inline-block; max-width: 280px; padding: 4px 10px; border: 1px solid GrayText; border-radius: 999px;
    background: Canvas; color: CanvasText; font: 12px/1.4 system-ui, sans-serif; opacity: 0.92;
  }
  button.badge { cursor: pointer; }
  button.badge:hover { opacity: 1; }
`;

export function createBadge(doc: Document): Badge {
  let host: HTMLElement | null = null;

  const ensureHost = (): ShadowRoot => {
    if (host?.isConnected && host.shadowRoot) return host.shadowRoot;
    host = doc.createElement("div");
    host.id = BADGE_ID;
    const root = host.attachShadow({ mode: "open" });
    const style = doc.createElement("style");
    style.textContent = STYLE;
    root.append(style);
    (doc.body ?? doc.documentElement).append(host);
    return root;
  };

  const clear = (root: ShadowRoot) => root.querySelectorAll(".badge").forEach((node) => node.remove());

  return {
    show({ text, onClick }) {
      const root = ensureHost();
      clear(root);
      const node = doc.createElement(onClick ? "button" : "span");
      node.className = "badge";
      node.textContent = text;
      if (onClick) {
        node.setAttribute("type", "button");
        node.addEventListener("click", onClick);
      }
      root.append(node);
    },
    hide() {
      host?.remove();
      host = null;
    },
  };
}
