import { afterEach, describe, expect, it } from "vitest";
import { wordPageHtml } from "../test/marumoriDom.ts";
import { isPlaced, place, wordPagePlacement } from "./placement.ts";

afterEach(() => document.body.replaceChildren());

const page = (options?: Parameters<typeof wordPageHtml>[0]) => {
  document.body.innerHTML = wordPageHtml(options);
};

describe("the word page's placement", () => {
  it("is its own section just before Example Sentences, matching the heading by its text", () => {
    page();
    const placement = wordPagePlacement(document);
    expect(placement.how).toBe("before");
    expect(placement.ref.className).toBe("example_sentences");
  });

  it("is after the Definitions section when there are no Example Sentences", () => {
    page({ examples: false });
    const placement = wordPagePlacement(document);
    expect(placement.how).toBe("after");
    // The whole Definitions block, never between its title and its body.
    expect(placement.ref.classList.contains("info")).toBe(true);
  });

  it("is at the end of the page when neither heading exists", () => {
    page({ examples: false, definitions: false });
    expect(wordPagePlacement(document)).toEqual({ how: "append", ref: document.getElementById("svelte") });
  });

  it("matches headings by text, not by case or spacing, and ignores other headings", () => {
    document.body.innerHTML = "<section><h3>Notes</h3></section><section><h3>  example   SENTENCES </h3><p>x</p></section>";
    expect(wordPagePlacement(document).ref.tagName).toBe("SECTION");
    expect(wordPagePlacement(document).how).toBe("before");
  });

  it("falls back to the body of a page with nothing recognisable", () => {
    document.body.innerHTML = "<p>nothing</p>";
    expect(wordPagePlacement(document)).toEqual({ how: "append", ref: document.body });
  });
});

describe("placing and keeping the panel", () => {
  it("puts the panel at the spot and knows it is there", () => {
    page();
    const host = document.createElement("div");
    const placement = wordPagePlacement(document);
    expect(isPlaced(host, placement)).toBe(false);
    place(host, placement);
    expect(host.nextElementSibling?.className).toBe("example_sentences");
    expect(isPlaced(host, placement)).toBe(true);
  });

  it("does not move a panel that is already in place", () => {
    page();
    const host = document.createElement("div");
    const placement = wordPagePlacement(document);
    place(host, placement);
    let moved = 0;
    new MutationObserver(() => moved++).observe(document.body, { childList: true, subtree: true });
    place(host, placement);
    return Promise.resolve().then(() => expect(moved).toBe(0));
  });

  it("moves the panel to the better spot when the heading appears later", () => {
    page({ examples: false, definitions: false });
    const host = document.createElement("div");
    place(host, wordPagePlacement(document));
    expect(document.getElementById("svelte")?.contains(host)).toBe(true);

    page();
    const again = wordPagePlacement(document);
    expect(isPlaced(host, again)).toBe(false);
    place(host, again);
    expect(host.nextElementSibling?.className).toBe("example_sentences");
  });

  it("counts an appended panel as placed anywhere inside the element", () => {
    page({ examples: false, definitions: false });
    const host = document.createElement("div");
    const placement = wordPagePlacement(document);
    place(host, placement);
    placement.ref.append(document.createElement("footer"));
    expect(isPlaced(host, placement)).toBe(true);
  });
});
