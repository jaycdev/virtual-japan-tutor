// Which JMdict entry a review question is about.
//
// MaruMori's review page has no ids in its DOM, but the queue it works through comes from its
// API (GET https://api.marumori.io/session/reviews, with the Learner's own session), and each
// vocabulary item there carries the JMdict entry number (`id`, the ent_seq) and its
// spellings. The page shows the item's text, so the Companion reads the queue once, finds the
// vocabulary item with that text, and uses its `id` (ADR 0018).
//
// Only ids and spellings are read from the queue, never a definition, story or progress
// (ADR 0002): everything else is dropped as the payload is decoded.

/** One vocabulary item of the queue, as far as the Companion reads it. */
export interface QueueWord {
  /** The JMdict entry (ent_seq). */
  entSeq: number;
  /** MaruMori's key for the item, when given. */
  key: string | null;
  /** The spelling the queue shows the item in now, when given. */
  currentForm: string | null;
  /** Every spelling the entry has. */
  spellings: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

const nonEmpty = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

/** The strings of a list of spellings (allKana, allKanji). */
function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((entry) => nonEmpty(entry) ?? []) : [];
}

/** The `text` of each entry of allForms ({ text, main }). */
function formTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((entry) => (isRecord(entry) ? (nonEmpty(entry.text) ?? []) : [])) : [];
}

/**
 * The vocabulary items of a review queue payload (`{ reviews: [...], success }`). Kanji items
 * (which carry no `id`) and anything that is not a vocabulary item with a JMdict number are
 * left out. Never throws on a payload of another shape.
 */
export function decodeReviewQueue(payload: unknown): QueueWord[] {
  if (!isRecord(payload) || !Array.isArray(payload.reviews)) return [];
  const words: QueueWord[] = [];
  for (const review of payload.reviews) {
    if (!isRecord(review)) continue;
    if (typeof review._id !== "string" || !review._id.startsWith("Vocabulary/")) continue;
    if (typeof review.id !== "string" || !/^\d+$/.test(review.id)) continue;
    const entSeq = Number(review.id);
    if (!Number.isSafeInteger(entSeq) || entSeq <= 0) continue;

    const currentForm = isRecord(review.currentForm) ? nonEmpty(review.currentForm.form) : null;
    words.push({
      entSeq,
      key: typeof review._key === "string" ? review._key : null,
      currentForm,
      spellings: [
        ...new Set([...(currentForm ? [currentForm] : []), ...formTexts(review.allForms), ...stringsOf(review.allKanji), ...stringsOf(review.allKana)]),
      ],
    });
  }
  return words;
}

export type WordMatch =
  | { status: "found"; entSeq: number }
  /** More than one entry has the text: the Companion shows nothing rather than guess. */
  | { status: "ambiguous" }
  | { status: "none" };

/**
 * The vocabulary item a question's text belongs to. An item that is shown in that very spelling
 * wins over one that merely has it among its spellings; several entries at the same step are
 * ambiguous. Items of the same entry (a word queued for its meaning and for its reading) are one.
 */
export function matchQuestionText(words: readonly QueueWord[], text: string): WordMatch {
  const wanted = text.trim();
  if (wanted === "") return { status: "none" };
  const decide = (candidates: QueueWord[]): WordMatch | null => {
    const entries = new Set(candidates.map((word) => word.entSeq));
    if (entries.size === 0) return null;
    const [only] = entries;
    return entries.size === 1 && only !== undefined ? { status: "found", entSeq: only } : { status: "ambiguous" };
  };
  return (
    decide(words.filter((word) => word.currentForm === wanted)) ??
    decide(words.filter((word) => word.spellings.includes(wanted))) ?? { status: "none" }
  );
}

/** The address of the queue. A study list the page is working through narrows it, as the page does. */
export function queueUrl(search: string): string {
  const url = new URL("https://api.marumori.io/session/reviews");
  const key = new URLSearchParams(search).get("studyListKey");
  if (key) url.searchParams.set("studyListKey", key);
  return url.toString();
}

/** What the queue says about a question's word. */
export type Resolution =
  | { status: "found"; entSeq: number }
  /** The word is not in the queue, or is in it more than once under different entries: nothing to show. */
  | { status: "none" }
  /** The queue could not be read just now (not signed in, offline, an answer that is not a queue). */
  | { status: "unavailable" };

export interface ReviewQueue {
  /**
   * The JMdict entry for a question. `identity` names the question: a text that is not in the
   * queue makes one more read of it (the queue can grow), but only once per identity, so a word
   * MaruMori never queued costs one call and not a loop. A read that failed is not remembered:
   * the next question (or the same one, asked again) reads it again.
   */
  resolve(text: string, identity: string): Promise<Resolution>;
  /** Starts reading the queue now, so the first question finds it read. A failed read is let be: the first question reads it again. */
  warm(): void;
}

/** The queue for one visit to the review page: `search` is the page's query string. */
export function createReviewQueue(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>, search: string): ReviewQueue {
  let loaded: Promise<QueueWord[]> | null = null;
  const reloaded = new Set<string>();

  const read = async (): Promise<QueueWord[]> => {
    const response = await fetchImpl(queueUrl(search), { credentials: "include", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`the review queue answered ${response.status}`);
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.reviews)) throw new Error("not a review queue");
    return decodeReviewQueue(payload);
  };
  const load = (fresh: boolean): Promise<QueueWord[]> => {
    if (loaded && !fresh) return loaded;
    const reading = read();
    loaded = reading;
    // A read that failed is tried again by the next question.
    reading.catch(() => {
      if (loaded === reading) loaded = null;
    });
    return reading;
  };

  return {
    warm() {
      load(false).catch(() => undefined);
    },
    async resolve(text, identity) {
      try {
        let match = matchQuestionText(await load(false), text);
        if (match.status === "none" && !reloaded.has(identity)) {
          reloaded.add(identity);
          match = matchQuestionText(await load(true), text);
        }
        return match.status === "found" ? { status: "found", entSeq: match.entSeq } : { status: "none" };
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}
