import { afterEach, describe, expect, it } from "vitest";
import { reviewPageHtml } from "../test/marumoriDom.ts";
import { isReviewPageUrl, readReviewQuestion } from "./reviewPage.ts";

afterEach(() => document.body.replaceChildren());

const show = (options?: Parameters<typeof reviewPageHtml>[0]) => {
  document.body.innerHTML = reviewPageHtml(options);
  return readReviewQuestion(document);
};

describe("the review page's address", () => {
  it("is /study-lists/reviews on MaruMori, with any query string", () => {
    expect(isReviewPageUrl("https://marumori.io/study-lists/reviews")).toBe(true);
    expect(isReviewPageUrl("https://marumori.io/study-lists/reviews?studyListKey=abc")).toBe(true);
    expect(isReviewPageUrl("https://marumori.io/study-lists/reviews/")).toBe(true);
  });

  it("is no other page", () => {
    expect(isReviewPageUrl("https://marumori.io/study-lists")).toBe(false);
    expect(isReviewPageUrl("https://marumori.io/study-lists/reviews/results")).toBe(false);
    expect(isReviewPageUrl("https://marumori.io/dictionary/vocabulary/37438")).toBe(false);
    expect(isReviewPageUrl("https://example.com/study-lists/reviews")).toBe(false);
    expect(isReviewPageUrl("not a url")).toBe(false);
  });
});

describe("a question that has not been answered", () => {
  it("is the vocabulary item with its text and what is asked, before the answer row", () => {
    const question = show({ asked: "Meaning" });
    expect(question).toMatchObject({ type: "vocabulary", text: "食べる", asked: "meaning", answered: false });
    expect(question?.placement).toEqual({ how: "after", ref: document.getElementById("question") });
  });

  it("is told apart from the same word asked for its reading", () => {
    const meaning = show({ asked: "Meaning" });
    const reading = show({ asked: "Reading" });
    expect(reading?.asked).toBe("reading");
    expect(reading?.identity).not.toBe(meaning?.identity);
  });
});

describe("a question that has been answered", () => {
  it.each(["correct", "incorrect"] as const)("is answered when the input is disabled (%s), and goes after the Redo / Next row", (state) => {
    const question = show({ answered: state });
    expect(question?.answered).toBe(true);
    expect(question?.placement?.how).toBe("after");
    expect(question?.placement?.ref.classList.contains("btns")).toBe(true);
    expect(question?.placement?.ref.nextElementSibling?.classList.contains("content_wrapper")).toBe(true);
  });

  it("finds the answer row by its Next and Redo buttons when MaruMori renames its classes", () => {
    const question = show({ answered: "correct", plainClasses: false });
    expect(question).toMatchObject({ type: "vocabulary", text: "食べる", answered: true });
    expect(question?.placement?.ref.querySelector("button")?.textContent?.trim()).toBe("Redo");
  });

  it("falls back to after the question when the answer row cannot be found", () => {
    show({ answered: true });
    document.querySelector(".btns")?.remove();
    expect(readReviewQuestion(document)?.placement?.ref).toBe(document.getElementById("question"));
  });
});

describe("where the panel goes and in which layout", () => {
  it("is before Meaning Story in the info area once answered, as the column layout", () => {
    const question = show({ answered: "correct", infoArea: "meaning" });
    expect(question?.layout).toBe("column");
    expect(question?.placement?.how).toBe("before");
    expect(question?.placement?.ref.querySelector("h4")?.textContent).toBe("Meaning Story");
  });

  it("falls back to after the Redo / Next row, compact, when the heading is not there", () => {
    for (const infoArea of [undefined, "other"] as const) {
      const question = show({ answered: "correct", ...(infoArea ? { infoArea } : {}) });
      expect(question?.layout).toBe("compact");
      expect(question?.placement?.how).toBe("after");
      expect(question?.placement?.ref.classList.contains("btns")).toBe(true);
    }
  });

  it("stays after the question block, compact, before answering", () => {
    const question = show({ infoArea: "meaning" });
    expect(question?.layout).toBe("compact");
    expect(question?.placement).toEqual({ how: "after", ref: document.getElementById("question") });
  });
});

describe("what the item is", () => {
  it("is a kanji item when the chip says Kanji", () => {
    expect(show({ type: "Kanji", text: "食" })).toMatchObject({ type: "kanji", text: "食" });
  });

  it("is told from the input's wrapper when the chips are gone", () => {
    expect(show({ type: "Vocabulary", plainClasses: false })?.type).toBe("vocabulary");
    expect(show({ type: "Kanji", text: "食", plainClasses: false })?.type).toBe("kanji");
  });

  it("is something else when neither says so", () => {
    document.body.innerHTML = reviewPageHtml({ plainClasses: false })
      .replace("meaning vocabulary input-wrapper", "meaning input-wrapper");
    expect(readReviewQuestion(document)?.type).toBe("other");
  });

  it("reads the text without furigana", () => {
    document.body.innerHTML = reviewPageHtml().replace("<span>食べる</span>", "<span><ruby>食<rt>た</rt></ruby>べる</span>");
    expect(readReviewQuestion(document)?.text).toBe("食べる");
  });
});

describe("the next question", () => {
  it("is a different question once the page shows another item", () => {
    const first = show({ answered: "correct" });
    const next = show({ text: "ありがとう" });
    expect(next).toMatchObject({ text: "ありがとう", answered: false });
    expect(next?.identity).not.toBe(first?.identity);
  });
});

describe("a page that is not showing a question", () => {
  it("gives nothing when there is no answer input, or no item text", () => {
    document.body.innerHTML = "<div><p>Results</p></div>";
    expect(readReviewQuestion(document)).toBeNull();
    document.body.innerHTML = reviewPageHtml().replace("<span>食べる</span>", "<span> </span>");
    expect(readReviewQuestion(document)).toBeNull();
  });
});
