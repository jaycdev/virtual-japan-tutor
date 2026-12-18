// A stand-in for the server's Mining routes, for the picker's tests: it answers what
// `api_request` is asked by path (the OCR, the tokenizer, the Sources, the Study Lists and the save) and
// reads the multipart body of a save back into a form.

import type { StoryToken } from "@vjt/api-client";

import type { InvokeCall } from "./fakeRust.ts";
import { jsonReply } from "./fakeRust.ts";

/** Words the fake tokenizer knows: their dictionary entry and reading. */
export const WORDS: Record<string, { entSeq: number; reading?: string }> = {
  猫: { entSeq: 1467640, reading: "ねこ" },
  好き: { entSeq: 1604890, reading: "すき" },
  犬: { entSeq: 1181540, reading: "いぬ" },
  暑い: { entSeq: 1223615, reading: "あつい" },
  今日: { entSeq: 1288810, reading: "きょう" },
};

/** The words of a text the way the server would split it: only dictionary words become tokens. */
export function tokensOf(text: string): StoryToken[] {
  const chars = Array.from(text);
  const tokens: StoryToken[] = [];
  let at = 0;
  while (at < chars.length) {
    const found = Object.keys(WORDS)
      .filter((word) => chars.slice(at, at + Array.from(word).length).join("") === word)
      .sort((a, b) => b.length - a.length)[0];
    if (found === undefined) {
      at += 1;
      continue;
    }
    const entry = WORDS[found]!;
    const end = at + Array.from(found).length;
    tokens.push({
      surface: found,
      start: at,
      end,
      tag: "known",
      showFurigana: entry.reading !== undefined,
      entSeq: entry.entSeq,
      ...(entry.reading ? { reading: entry.reading } : {}),
    });
    at = end;
  }
  return tokens;
}

export interface ServerScript {
  /** The OCR reply. */
  ocr?: Uint8Array | { reject: unknown };
  /** The reply to a tokenize request, by the text asked about. Default: the fake dictionary. */
  tokenize?: (text: string) => Uint8Array;
  /** The reply to the Sources request. */
  sources?: Uint8Array | { reject: unknown };
  /** The reply to a save, given the form that was posted. */
  save?: (form: PostedForm, call: InvokeCall) => Uint8Array | { reject: unknown };
  /** The reply to the Study Lists request. Default: the Learner has not connected MaruMori (409). */
  studyLists?: Uint8Array | { reject: unknown };
  /** The reply to adding Target Words to a Study List, given the JSON body that was posted. */
  studyListAdd?: (
    body: StudyListAddBody,
    call: InvokeCall,
  ) => Uint8Array | { reject: unknown } | Promise<Uint8Array | { reject: unknown }>;
}

/** What the Scanner posts to `/mining/marumori/study-list-items`. */
export interface StudyListAddBody {
  listKey: string;
  targets: { entSeq: number; spelling: string }[];
}

function answer(reply: Uint8Array | { reject: unknown }): Uint8Array {
  if (reply instanceof Uint8Array) return reply;
  throw reply.reject;
}

/** The text a tokenize request asked about, from its JSON body. */
function askedText(call: InvokeCall): string {
  return (JSON.parse(new TextDecoder().decode(call.args as Uint8Array)) as { text: string }).text;
}

/** A multipart body read back: its text fields, and its files with their type and bytes. */
export class PostedForm {
  private readonly parts: { name: string; filename: string | undefined; type: string | undefined; bytes: Buffer }[];

  constructor(parts: PostedForm["parts"]) {
    this.parts = parts;
  }

  has(name: string): boolean {
    return this.parts.some((part) => part.name === name);
  }

  /** A text field, decoded as UTF-8. */
  get(name: string): string | undefined {
    return this.parts.find((part) => part.name === name)?.bytes.toString("utf8");
  }

  /** A file field: its name, media type and bytes. */
  file(name: string): { filename: string | undefined; type: string | undefined; bytes: number[] } | undefined {
    const part = this.parts.find((candidate) => candidate.name === name && candidate.filename !== undefined);
    return part ? { filename: part.filename, type: part.type, bytes: [...part.bytes] } : undefined;
  }
}

/**
 * The form a save posted, read the way the server would read it. (Not through `Response.formData`:
 * in jsdom the platform's `File` is not the one it checks for.)
 */
export function readForm(call: InvokeCall): PostedForm {
  const contentType = call.headers["x-vjt-content-type"] ?? "";
  const boundary = /boundary=(.+)$/.exec(contentType)?.[1];
  if (!boundary) throw new Error(`not a multipart body: ${contentType}`);
  const body = Buffer.from(call.args as Uint8Array);
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: ConstructorParameters<typeof PostedForm>[0] = [];
  let at = body.indexOf(delimiter);
  while (at !== -1) {
    const start = at + delimiter.length;
    const next = body.indexOf(delimiter, start);
    if (next === -1) break;
    // Between the delimiter and the next one: CRLF, headers, a blank line, the content, CRLF.
    const part = body.subarray(start + 2, next - 2);
    const split = part.indexOf("\r\n\r\n");
    const headers = part.subarray(0, split).toString("utf8");
    const name = /name="([^"]*)"/.exec(headers)?.[1] ?? "";
    parts.push({
      name,
      filename: /filename="([^"]*)"/.exec(headers)?.[1],
      type: /Content-Type: ([^\r\n]+)/i.exec(headers)?.[1],
      bytes: part.subarray(split + 4),
    });
    at = next;
  }
  return new PostedForm(parts);
}

/** Answers one `api_request` call by its path, or says it was not expected. */
export function respond(call: InvokeCall, script: ServerScript): unknown {
  const path = call.headers["x-vjt-path"];
  switch (path) {
    case "/mining/ocr":
      return answer(script.ocr ?? jsonReply(200, { text: "猫が好きです。" }));
    case "/mining/tokenize": {
      const text = askedText(call);
      return script.tokenize ? script.tokenize(text) : jsonReply(200, { ja: text, tokens: tokensOf(text), phrases: [] });
    }
    case "/mining/sources":
      return answer(script.sources ?? jsonReply(200, []));
    case "/mining/marumori/study-lists":
      return answer(
        script.studyLists ?? jsonReply(409, { code: "marumori_not_connected", message: "MaruMori is not connected" }),
      );
    case "/mining/marumori/study-list-items": {
      const add = script.studyListAdd;
      if (!add) throw new Error("this test did not expect words to be added to a Study List");
      // May be a promise: a slow answer, for the test to settle when it likes.
      return Promise.resolve(add(JSON.parse(new TextDecoder().decode(call.args as Uint8Array)) as StudyListAddBody, call)).then(answer);
    }
    case "/mining/sentences":
      if (call.headers["x-vjt-method"] === "POST") {
        const save = script.save;
        if (!save) throw new Error("this test did not expect a save");
        return answer(save(readForm(call), call));
      }
      throw new Error(`unexpected request ${path}`);
    default:
      throw new Error(`unexpected request ${String(path)}`);
  }
}
