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

/** A spelling written as a bare string or as an object that carries it. */
function spellingOf(value: unknown): string | null {
  if (typeof value === "string") return value === "" ? null : value;
  if (isRecord(value)) {
    for (const field of ["text", "form"]) {
      const text = value[field];
      if (typeof text === "string" && text !== "") return text;
    }
  }
  return null;
}

function spellingsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.flatMap((entry) => spellingOf(entry) ?? []) : [];
}

/**
 * The vocabulary items of a review queue payload (`{ reviews: [...] }`). Kanji items and
 * anything that is not a vocabulary item with a JMdict number are left out. Never throws on a
 * payload of another shape.
 */
export function decodeReviewQueue(payload: unknown): QueueWord[] {
  if (!isRecord(payload) || !Array.isArray(payload.reviews)) return [];
  const words: QueueWord[] = [];
  for (const review of payload.reviews) {
    if (!isRecord(review)) continue;
    if (typeof review._id !== "string" || !review._id.startsWith("Vocabulary/")) continue;
    const id = review.id;
    const digits = typeof id === "string" ? id : typeof id === "number" ? String(id) : "";
    if (!/^\d+$/.test(digits)) continue;
    const entSeq = Number(digits);
    if (!Number.isSafeInteger(entSeq) || entSeq <= 0) continue;

    const currentForm = isRecord(review.currentForm) ? spellingOf(review.currentForm) : null;
    words.push({
      entSeq,
      key: typeof review._key === "string" ? review._key : null,
      currentForm,
      spellings: [
        ...new Set([...(currentForm ? [currentForm] : []), ...spellingsOf(review.allForms), ...spellingsOf(review.allKanji), ...spellingsOf(review.allKana)]),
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

export interface ReviewQueue {
  /**
   * The JMdict entry for a question, or null when the text matches no entry or more than one.
   * `identity` names the question: a text that is not in the queue makes one more read of it
   * (the queue can grow), but only once per identity, so a word MaruMori never queued costs
   * one call and not a loop.
   */
  entSeqFor(text: string, identity: string): Promise<number | null>;
}

/** The queue for one visit to the review page: `search` is the page's query string. */
export function createReviewQueue(fetchImpl: (input: string, init?: RequestInit) => Promise<Response>, search: string): ReviewQueue {
  let loaded: Promise<QueueWord[]> | null = null;
  const reloaded = new Set<string>();

  const read = async (): Promise<QueueWord[]> => {
    const response = await fetchImpl(queueUrl(search), { credentials: "include", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`the review queue answered ${response.status}`);
    return decodeReviewQueue(await response.json());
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
    async entSeqFor(text, identity) {
      try {
        let match = matchQuestionText(await load(false), text);
        if (match.status === "none" && !reloaded.has(identity)) {
          reloaded.add(identity);
          match = matchQuestionText(await load(true), text);
        }
        return match.status === "found" ? match.entSeq : null;
      } catch {
        return null;
      }
    },
  };
}
