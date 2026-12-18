// Where the panel goes on MaruMori's pages, and keeping it there while the single-page app
// redraws around it. Nothing selects by MaruMori's hashed classes: a word page's sections are
// found by their h3 headings' text.

/** A spot next to an element of MaruMori's page. */
export interface Placement {
  how: "before" | "after" | "append";
  ref: Element;
}

/** Whether `host` is already at the spot. An appended panel only has to be inside the element. */
export function isPlaced(host: Element, placement: Placement): boolean {
  if (!host.isConnected) return false;
  switch (placement.how) {
    case "before":
      return host.nextElementSibling === placement.ref;
    case "after":
      return host.previousElementSibling === placement.ref;
    case "append":
      return placement.ref.contains(host);
  }
}

/** Puts `host` at the spot, unless it is there already (so a redraw is not made worse by moving it again). */
export function place(host: Element, placement: Placement): void {
  if (isPlaced(host, placement)) return;
  if (placement.how === "before") placement.ref.before(host);
  else if (placement.how === "after") placement.ref.after(host);
  else placement.ref.append(host);
}

const HEADING = "h1, h2, h3, h4, h5, h6";

const clean = (text: string | null): string => (text ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The heading (an h3 unless `selector` says otherwise) with this text, if the page has one. */
function findHeading(doc: Document, text: string, selector = "h3"): Element | null {
  const wanted = text.toLowerCase();
  return [...doc.querySelectorAll(selector)].find((heading) => clean(heading.textContent) === wanted) ?? null;
}

/**
 * The block a heading belongs to: the heading, or the highest ancestor that starts with it
 * and holds no other heading. Whatever wraps a section on MaruMori's page (a header row, a
 * card), the panel then goes beside the whole section and never between its title and body.
 */
function sectionOf(heading: Element): Element {
  let section = heading;
  for (let parent = section.parentElement; parent; parent = section.parentElement) {
    if (parent.localName === "body" || parent.localName === "html") break;
    if (parent.firstElementChild !== section) break;
    if (parent.querySelectorAll(HEADING).length > 1) break;
    section = parent;
  }
  return section;
}

/**
 * The panel's place on a word page: its own section just before "Example Sentences", or after
 * "Definitions" when there is no such heading, or else at the end of the main content.
 */
export function wordPagePlacement(doc: Document): Placement {
  const examples = findHeading(doc, "Example Sentences");
  if (examples) return { how: "before", ref: sectionOf(examples) };
  const definitions = findHeading(doc, "Definitions");
  if (definitions) return { how: "after", ref: sectionOf(definitions) };
  return { how: "append", ref: doc.querySelector("main, [role='main']") ?? doc.querySelector("#svelte") ?? doc.body };
}

/**
 * The panel's place in a review's info area (shown once a question is answered): its own
 * section just before "Meaning Story", at the top of the right column. Null when the heading
 * is not there (another tab is selected, MaruMori renamed it, the area has not drawn yet).
 * Its heading is an h4 there, but any level counts; the section is MaruMori's own story block
 * (".story-edit-wrapper") when that plain class is there, else found like a word page's.
 */
export function reviewInfoPlacement(doc: Document): Placement | null {
  const meaning = findHeading(doc, "Meaning Story", HEADING);
  if (!meaning) return null;
  return { how: "before", ref: meaning.closest(".story-edit-wrapper") ?? sectionOf(meaning) };
}
