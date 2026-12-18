import type { MinedSentenceTarget } from "@vjt/api-client";

/** The longest sentence the server keeps, in characters (it trims the text first). */
export const MAX_SENTENCE_LENGTH = 200;
/** The longest Source the server keeps, in characters. */
export const MAX_SOURCE_LENGTH = 100;

/** How many characters a text has, counting a character outside the BMP once like the server does. */
export function sentenceLength(text: string): number {
  return Array.from(text).length;
}

/** What it takes to save a Mined Sentence (POST /mining/sentences); the web and the Scanner both fill it. */
export interface SentenceFormInput {
  text: string;
  /** Empty for none. */
  source: string;
  targets: MinedSentenceTarget[];
  /** The picture, already a WebP within the server's limits (the client's job to get it there). */
  snapshot?: Blob;
  /** The sound, already Opus in Ogg within the server's limits. */
  voiceClip?: Blob;
  /** Merge into the sentence the server reports as a duplicate, instead of being refused. */
  merge?: boolean;
  /** With `merge`: take the picture sent in place of the one the kept sentence has. */
  replaceSnapshot?: boolean;
  /** With `merge`: take the Voice Clip sent in place of the one the kept sentence has. */
  replaceVoiceClip?: boolean;
}

/**
 * The multipart body of a save: the Target Words travel as a JSON string, the flags as
 * "true" or "false", and the media as files the server checks by their bytes (ADR 0019).
 */
export function buildSentenceForm(input: SentenceFormInput): FormData {
  const form = new FormData();
  form.set("text", input.text);
  form.set("source", input.source);
  form.set("targets", JSON.stringify(input.targets));
  form.set("merge", String(input.merge === true));
  form.set("replaceSnapshot", String(input.replaceSnapshot === true));
  form.set("replaceVoiceClip", String(input.replaceVoiceClip === true));
  if (input.snapshot) form.set("snapshot", input.snapshot, "snapshot.webp");
  if (input.voiceClip) form.set("voiceClip", input.voiceClip, "voice-clip.ogg");
  return form;
}
