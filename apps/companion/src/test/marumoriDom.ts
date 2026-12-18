// MaruMori's pages as the Companion sees them, rebuilt from what the live pages showed (their
// plain class names and structure; the hashed svelte-xxxx classes are there too, with made-up
// hashes, to prove nothing relies on them). No MaruMori content: placeholder texts only.

export interface ReviewPageOptions {
  type?: "Vocabulary" | "Kanji";
  /** The item's text, large at the top. */
  text?: string;
  /** What is asked: "Meaning" or "Reading". */
  asked?: "Meaning" | "Reading";
  /** The input is disabled and the Redo / Next row and the info area are shown. */
  answered?: boolean | "correct" | "incorrect";
  /** Leave off the plain class names that only describe the layout (the item text's own stays), as a redeploy might. */
  plainClasses?: boolean;
  /**
   * What the answered page's info area shows besides its tabs (none by default): the "Primary"
   * tab's two columns, the right one starting with the "Meaning Story" section ("meaning"), or
   * another tab's content, with no such heading ("other").
   */
  infoArea?: "meaning" | "other";
}

const story = (title: string) => `
  <div class="story-edit-wrapper svelte-dabc">
    <div class="story-title-wrapper svelte-eabc"><div class="title"><h4>${title}</h4></div><button class="button">EDIT</button></div>
    <p>Placeholder story.</p>
  </div>`;

/** The review page's question block, answer row and info area. */
export function reviewPageHtml(options: ReviewPageOptions = {}): string {
  const { type = "Vocabulary", text = "食べる", asked = "Meaning", answered = false, plainClasses = true, infoArea } = options;
  const state = answered === true ? "correct" : answered === false ? "" : answered;
  const c = (names: string) => (plainClasses ? names : "");
  const wrapperClasses = `${asked.toLowerCase()} ${type.toLowerCase()} input-wrapper ${state}`.trim();
  return `
    <div class="${c("page_wrapper")} svelte-1abc">
      <div class="${c("top")} svelte-2abc"><button class="button svelte-3abc">Results</button></div>
      <div class="${c("quiz_progress")} svelte-4abc"><div class="quiz_progress_bar"></div></div>
      <div class="${c("top_wrap")} svelte-5abc" id="question">
        <div class="main_item_wrapper ${type.toLowerCase()}_wrapper ${asked.toLowerCase()}_wrapper svelte-6abc"><span>${text}</span></div>
        <div class="${c("item_types")} svelte-7abc">
          <div class="${c("item_type_value")} svelte-8abc"><span>${type}</span></div>
          <div class="${c(`item_type_value ${asked.toLowerCase()}`)} svelte-9abc"><span>${asked}</span></div>
        </div>
        <div class="${wrapperClasses} svelte-aabc">
          <div class="tooltip bottom tooltip-internal"></div>
          <div class="bg">
            <form><fieldset><input class="pan_input input_${asked.toLowerCase()}" type="text" placeholder="${asked.toLowerCase()}" ${answered ? "disabled" : ""} /></fieldset></form>
            <button class="next-arrow"></button>
          </div>
        </div>
      </div>
      ${
        answered
          ? `<div class="${c("btns")} svelte-babc">
               <button class="button button_type--yellow small"><span>Redo</span></button>
               <button class="button button_type--green small"><span>Next</span></button>
             </div>
             <div class="${c("content_wrapper")} svelte-cabc">
               <div class="side-menu"><button>Primary</button><button>Used In</button><button>Composition</button><button>Sentences</button><button>Extra Info</button></div>
               ${
                 infoArea === "meaning"
                   ? `<div class="content-wrapper svelte-fabc"><div class="full_wrap svelte-gabc">
                        <div class="left_big svelte-habc"><h4>Meaning</h4><h4>Reading</h4></div>
                        <div class="right_big svelte-iabc">${story("Meaning Story")}${story("Reading Story")}</div>
                      </div></div>`
                   : infoArea === "other"
                     ? `<div class="content-wrapper svelte-fabc"><div class="full_wrap svelte-gabc"><div class="right_big svelte-iabc"><h4>Related Items</h4><div></div></div></div></div>`
                     : ""
               }
             </div>`
          : ""
      }
    </div>`;
}

/** A word page's sections, as h3 headings in their own wrappers (the shape the live page has). */
export function wordPageHtml(options: { examples?: boolean; definitions?: boolean } = {}): string {
  const { examples = true, definitions = true } = options;
  return `
    <div id="svelte">
      <div class="kanji_page_wrapper">
        <div class="vocab-card">
          <div class="left-bar">
            <div class="pronunciation-wrapper"><h3 class="title">Pronunciation</h3><div></div></div>
            <div class="related"><h3>Contains Kanji</h3><div></div></div>
          </div>
          <div class="right-bar">
            ${
              definitions
                ? `<div class="info detailsPage">
                     <div class="header"><h3 class="title">Definitions</h3><div class="actions"></div></div>
                     <div class="definitions"><p class="gloss"></p></div>
                   </div>`
                : ""
            }
            <div class="right">
              <div class="story-title-wrapper"><div class="title"><h3>Meaning Story</h3></div></div>
              <div class="story-title-wrapper"><div class="title"><h3>Reading Story</h3></div></div>
            </div>
          </div>
        </div>
        <div class="bottom_wrapper">
          ${examples ? `<div class="example_sentences"><h3 class="title">Example Sentences</h3><div class="sentences"></div><div class="load-more"></div></div>` : ""}
          <h3 class="title">Your Statistics</h3>
          <div class="stats_wrapper"></div>
        </div>
      </div>
    </div>`;
}
