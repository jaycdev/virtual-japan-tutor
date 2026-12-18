// The Mined Sentence routes of the stateful fake API (issue #151): the listing
// with its Source and word filters, one sentence, edit, delete, translation on
// request, the Sources, tokenizing, and the multipart save with its duplicate
// and merge rules. It mirrors what the Go server answers (api/openapi.yaml), but
// only as far as the web tests need: nothing here is the source of truth.
import type { MinedSentence, MinedSentenceTarget, MiningSentence, StoryToken } from "@vjt/api-client";

export type TranslationAnswer = "ok" | "not_assigned" | "failed";

/** What a save sent, as the fake saw it: fields as strings, the picture as its type and size. */
export interface SavedForm {
  text: string;
  source: string;
  targets: MinedSentenceTarget[];
  merge: string | null;
  replaceSnapshot: string | null;
  snapshot: { type: string; size: number } | null;
}

export interface MiningFake {
  /** The Learner's Mined Sentences, newest first. Tests read and change it directly. */
  sentences: MinedSentence[];
  /** Words the tokenizer knows: surface to ent_seq. Everything else comes back as unlinked tokens. */
  words: Record<string, number>;
  /** What POST /mining/sentences/{id}/translation answers with. */
  translateAnswer: TranslationAnswer;
  /** Every save the fake accepted or refused, in order. */
  saves: SavedForm[];
  handle(req: Request, body: unknown): Promise<Response | undefined>;
}

const json = (value: unknown, status = 200) => Response.json(value, { status });

/** The comparison the server uses for duplicates: NFKC with whitespace removed. */
const normal = (text: string) => text.normalize("NFKC").replace(/\s+/g, "");

export function createMiningFake(
  initial: MinedSentence[],
  words: Record<string, number> = {},
): MiningFake {
  let next = 0;
  const fake: MiningFake = {
    sentences: [...initial],
    words,
    translateAnswer: "ok",
    saves: [],
    handle,
  };

  function duplicateOf(text: string, source: string, except?: string): MinedSentence | undefined {
    return fake.sentences.find((s) => s.id !== except && normal(s.text) === normal(text) && s.source === source);
  }

  function tokenize(text: string): MiningSentence {
    const chars = Array.from(text);
    const known = Object.keys(fake.words).sort((a, b) => b.length - a.length);
    const tokens: StoryToken[] = [];
    for (let at = 0; at < chars.length; ) {
      const rest = chars.slice(at).join("");
      const hit = known.find((surface) => rest.startsWith(surface));
      const length = hit ? Array.from(hit).length : 1;
      const surface = chars.slice(at, at + length).join("");
      tokens.push({
        surface,
        start: at,
        end: at + length,
        reading: hit ? "よみ" : "",
        dictionary: hit ? surface : undefined,
        entSeq: hit ? fake.words[hit] : undefined,
        tag: "unknown",
        showFurigana: false,
      });
      at += length;
    }
    return { ja: text, tokens, phrases: [] };
  }

  async function handle(req: Request, body: unknown): Promise<Response | undefined> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (req.method === "GET" && path === "/mining/sentences") {
      const entSeq = url.searchParams.get("entSeq");
      // A present, empty `source` is "no Source"; an absent one is no filter.
      const source = url.searchParams.has("source") ? url.searchParams.get("source") : null;
      const items = fake.sentences.filter(
        (m) =>
          (entSeq === null || m.targets.some((t) => String(t.entSeq) === entSeq)) &&
          (source === null || m.source === source),
      );
      const limit = Number(url.searchParams.get("limit") ?? "50");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      return json({ items: items.slice(offset, offset + limit), total: items.length, limit, offset });
    }

    if (req.method === "GET" && path === "/mining/sources") {
      const counts = new Map<string, number>();
      for (const s of fake.sentences) counts.set(s.source, (counts.get(s.source) ?? 0) + 1);
      const sources = [...counts].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count);
      return json(sources);
    }

    if (req.method === "POST" && path === "/mining/tokenize") {
      const text = String((body as { text?: string }).text ?? "").trim();
      if (text === "" || Array.from(text).length > 200) {
        return json({ code: "invalid_text", message: "text must be 1 to 200 characters" }, 400);
      }
      return json(tokenize(text));
    }

    if (req.method === "POST" && path === "/mining/sentences") return save(body as SavedForm);

    // The media routes: the bytes are `snapshot:<id>` / `voice-clip:<id>`, so a test can tell what it was given.
    const mediaMatch = /^\/mining\/sentences\/([^/]+)\/(snapshot|voice-clip)$/.exec(path);
    if (req.method === "GET" && mediaMatch) {
      const [, id, kind] = mediaMatch;
      const sentence = fake.sentences.find((m) => m.id === id);
      const has = kind === "snapshot" ? sentence?.hasSnapshot : sentence?.hasVoiceClip;
      if (!has) return json({ code: "not_found", message: "not found" }, 404);
      return new Response(new TextEncoder().encode(`${kind}:${id}`), {
        status: 200,
        headers: { "Content-Type": kind === "snapshot" ? "image/webp" : "audio/ogg", "Cache-Control": "private" },
      });
    }

    const translation = /^\/mining\/sentences\/([^/]+)\/translation$/.exec(path);
    if (req.method === "POST" && translation) {
      const sentence = fake.sentences.find((m) => m.id === translation[1]);
      if (!sentence) return json({ code: "not_found", message: "not found" }, 404);
      if (fake.translateAnswer === "not_assigned") {
        return json({ code: "translation_not_assigned", message: "no AI Provider is assigned to the story task" }, 409);
      }
      if (fake.translateAnswer === "failed") {
        return json({ code: "translation_unreachable", message: "cannot reach the translation provider" }, 502);
      }
      sentence.translation = `Translated: ${sentence.text}`;
      return json(sentence);
    }

    const one = /^\/mining\/sentences\/([^/]+)$/.exec(path);
    if (one) {
      const index = fake.sentences.findIndex((m) => m.id === one[1]);
      const sentence = fake.sentences[index];
      if (!sentence) return json({ code: "not_found", message: "not found" }, 404);
      if (req.method === "GET") return json(sentence);
      if (req.method === "DELETE") {
        fake.sentences.splice(index, 1);
        return new Response(null, { status: 204 });
      }
      if (req.method === "PATCH") return edit(sentence, index, body as Partial<MinedSentence>);
    }

    return undefined;
  }

  function edit(sentence: MinedSentence, index: number, patch: Partial<MinedSentence>): Response {
    const text = patch.text === undefined ? sentence.text : patch.text.trim();
    const source = patch.source === undefined ? sentence.source : patch.source.trim();
    const targets = patch.targets ?? sentence.targets;
    if (text === "" || Array.from(text).length > 200) {
      return json({ code: "invalid_text", message: "text must be 1 to 200 characters" }, 400);
    }
    if (targets.length > 50) {
      return json({ code: "too_many_targets", message: "a sentence can have at most 50 Target Words" }, 400);
    }
    if (targets.length === 0) {
      fake.sentences.splice(index, 1);
      return new Response(null, { status: 204 });
    }
    const existing = duplicateOf(text, source, sentence.id);
    if (existing) {
      return json({ code: "duplicate_mined_sentence", message: "you already have this sentence", existing }, 409);
    }
    const changedText = text !== sentence.text;
    Object.assign(sentence, {
      text,
      source,
      targets,
      translation: changedText ? null : sentence.translation,
      updatedAt: "2026-12-02T10:00:00Z",
    });
    return json(sentence);
  }

  function save(form: SavedForm): Response {
    fake.saves.push(form);
    const text = form.text.trim();
    const source = form.source.trim();
    const existing = duplicateOf(text, source);
    const merge = form.merge === "true";
    if (existing && !merge) {
      return json({ code: "duplicate_mined_sentence", message: "you already have this sentence", existing }, 409);
    }
    if (existing) {
      const merged = [...existing.targets];
      for (const t of form.targets) {
        if (!merged.some((m) => m.entSeq === t.entSeq && m.spelling === t.spelling)) merged.push(t);
      }
      if (merged.length > 50) {
        return json({ code: "too_many_targets", message: "a sentence can have at most 50 Target Words" }, 400);
      }
      existing.targets = merged;
      if (form.snapshot && (!existing.hasSnapshot || form.replaceSnapshot === "true")) existing.hasSnapshot = true;
      return json(existing, 200);
    }
    if (form.targets.length > 50) {
      return json({ code: "too_many_targets", message: "a sentence can have at most 50 Target Words" }, 400);
    }
    next += 1;
    const sentence: MinedSentence = {
      id: `10000000-0000-4000-8000-${String(next).padStart(12, "0")}`,
      text,
      source,
      targets: form.targets,
      translation: null,
      hasSnapshot: form.snapshot !== null,
      hasVoiceClip: false,
      createdAt: "2026-12-02T09:00:00Z",
      updatedAt: "2026-12-02T09:00:00Z",
    };
    fake.sentences.unshift(sentence);
    return json(sentence, 201);
  }

  return fake;
}

/**
 * A multipart save as the fake reads it: text fields, `targets` parsed, the
 * picture as its type and size. The body is read as text and split on the
 * boundary rather than through `Request.formData()`, which does not take the
 * jsdom Blob a test's picture is; the picture's bytes do not survive that
 * hand-over either, so its size here is only what the part carried.
 */
export async function readSaveForm(req: Request): Promise<SavedForm> {
  const boundary = /boundary=(.+)$/.exec(req.headers.get("content-type") ?? "")?.[1];
  if (!boundary) throw new Error("the save is not multipart");
  const fields = new Map<string, string>();
  let snapshot: SavedForm["snapshot"] = null;
  for (const part of (await req.text()).split(`--${boundary}`)) {
    const split = part.indexOf("\r\n\r\n");
    if (split === -1) continue;
    const head = part.slice(0, split);
    const value = part.slice(split + 4).replace(/\r\n$/, "");
    const name = /name="([^"]*)"/.exec(head)?.[1];
    if (name === undefined) continue;
    if (/filename=/.test(head)) {
      snapshot = { type: /Content-Type: (.+)/i.exec(head)?.[1]?.trim() ?? "", size: value.length };
    } else {
      fields.set(name, value);
    }
  }
  return {
    text: fields.get("text") ?? "",
    source: fields.get("source") ?? "",
    targets: JSON.parse(fields.get("targets") ?? "[]") as MinedSentenceTarget[],
    merge: fields.get("merge") ?? null,
    replaceSnapshot: fields.get("replaceSnapshot") ?? null,
    snapshot,
  };
}
