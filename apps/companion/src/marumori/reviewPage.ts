// Reading MaruMori's review page. It is a single-page app whose DOM has no ids and whose
// svelte-xxxx classes change with every deploy, so nothing here selects by them. What it relies
// on is what a Learner sees, and the few plain class names that describe it:
//
//   - the answer is an <input type=text> inside form > fieldset, and it is disabled once the
//     question has been answered;
//   - the input sits in a wrapper (class "input-wrapper") that is a child of the question's
//     block, which also holds the item's text (".main_item_wrapper", large at the top) and the
//     chips that say what kind of item it is and what is asked (".item_type_value":
//     "Vocabulary" or "Kanji", then "Meaning" or "Reading");
//   - after answering, "Redo" and "Next" buttons (a ".btns" row) appear below the question,
//     then the info area with its tabs; its right column (".right_big") starts with the
//     "Meaning Story" section (".story-edit-wrapper", an h4 heading), where the panel goes.
//
// Where a plain class is missing, the text of the buttons and chips stands in for it.

import type { PanelLayout } from "../panel.ts";
import { reviewInfoPlacement, type Placement } from "./placement.ts";

/** The review page's address: /study-lists/reviews, whatever its query string. */
export function isReviewPageUrl(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  return url.hostname === "marumori.io" && /^\/study-lists\/reviews\/?$/.test(url.pathname);
}

export type ReviewItemType = "vocabulary" | "kanji" | "other";

/** The question the review page is showing. */
export interface ReviewQuestion {
  type: ReviewItemType;
  /** The item's text as shown (no furigana). */
  text: string;
  /** What is asked ("meaning" or "reading"), as the chip or the input says. */
  asked: string;
  /** Whether the Learner has answered: the input is disabled. */
  answered: boolean;
  /** Names the question: the same one is the same text, type and kind of question. */
  identity: string;
  /**
   * Where the panel goes: once answered, before "Meaning Story" in the info area, else after the
   * answer row; before answering (if shown early), after the question block.
   */
  placement: Placement | null;
  /** The panel's layout at that spot: "column" in the info area's right column, else "compact". */
  layout: PanelLayout;
}

const clean = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();

/** An element's text without furigana (<rt>, <rp>). */
function textWithoutReadings(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("rt, rp").forEach((node) => node.remove());
  return clean(copy.textContent);
}

function typeOf(label: string): ReviewItemType | null {
  const lower = label.toLowerCase();
  if (lower.startsWith("vocab")) return "vocabulary";
  if (lower.startsWith("kanji")) return "kanji";
  return null;
}

/** The row of Redo / Next buttons after the question block, which only exists once it is answered. */
function answerRow(block: Element): Element | null {
  for (let node = block.nextElementSibling; node; node = node.nextElementSibling) {
    if (node.classList.contains("btns")) return node;
    const labels = [...node.querySelectorAll("button")].map((button) => clean(button.textContent));
    if (labels.includes("Next") || labels.includes("Redo")) return node;
  }
  return null;
}

/**
 * The question on screen, or null when the page is not showing one (between questions, results,
 * or a layout this does not recognise).
 */
export function readReviewQuestion(doc: Document): ReviewQuestion | null {
  const input = doc.querySelector<HTMLInputElement>("form fieldset input[type='text']");
  if (!input) return null;
  const wrapper = input.closest(".input-wrapper") ?? input.closest("form")?.parentElement ?? null;
  const block = wrapper?.parentElement ?? null;
  if (!wrapper || !block) return null;

  const itemElement = block.querySelector(".main_item_wrapper");
  const text = itemElement ? textWithoutReadings(itemElement) : "";
  if (text === "") return null;

  const chips = [...block.querySelectorAll(".item_type_value")].map((chip) => clean(chip.textContent));
  const type =
    typeOf(chips[0] ?? "") ??
    (wrapper.classList.contains("vocabulary") ? "vocabulary" : wrapper.classList.contains("kanji") ? "kanji" : "other");
  const asked = (chips[1] ?? input.placeholder).toLowerCase();

  const answered = input.disabled;
  const row = answered ? answerRow(block) : null;
  const info = answered ? reviewInfoPlacement(doc) : null;
  const placement: Placement = info ?? (row ? { how: "after", ref: row } : { how: "after", ref: block });
  return { type, text, asked, answered, identity: `${type}|${text}|${asked}`, placement, layout: info ? "column" : "compact" };
}
