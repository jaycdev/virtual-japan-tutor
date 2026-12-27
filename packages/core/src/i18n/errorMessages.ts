/**
 * The server speaks English whatever the Learner's Interface Language says (it
 * is one server shared by both apps, and its logs stay greppable). So the
 * failure lines a request shows are mapped here: English keeps showing the
 * server's own sentence, and Japanese substitutes a translated line for the
 * code — one generic sentence per code, since the server varies its English
 * per endpoint ("unknown item kind", "bad story id", …) and the message a
 * Learner can act on is about the code, not the wording.
 *
 * Unknown codes, and any non-Japanese language, fall back to the caller's
 * fallbackMessage: the server's words, which today is all Learners ever see.
 */

import type { PracticeExercise } from "@vjt/api-client";
import type { InterfaceLanguage } from "./language.ts";
import { translatePlain } from "./translate.ts";
import type { StringKey } from "./strings.ts";

/**
 * The server error codes this client translates, hand-maintained to mirror
 * the codes the Go API answers with. Not generated: the i18n test walks this
 * list against the table, so a new server code only fails CI once it is
 * listed here. When the server gains a code, add it here and give it a table
 * entry; until then an unknown code falls back to the server's own English.
 * The codes live in three literal shapes under apps/server/internal/ — grep
 * for `writeError(` (the HTTP error responses), `apiErr` (the error structs
 * they carry) and `Code:` (where each code string is written) to see every
 * code the server can answer with.
 */
export const ERROR_CODES = [
  "bad_request",
  "internal",
  "unauthorized",
  "invalid_credentials",
  "too_many_attempts",
  "payload_too_large",
  "not_found",
  "invalid_settings",
  "invalid_rating",
  "story_not_ready",
  "invalid_question",
  "invalid_answer",
  "invalid_input",
  "invalid_threshold",
  "invalid_preference",
  "invalid_timezone",
  "generation_running",
  "no_story",
  "practice_no_items",
  "kanji_detective_no_items",
  "synonym_showdown_no_items",
  "listening_dictation_no_items",
  "mined_recall_no_items",
  "particle_sprint_no_items",
  "meanwhile_no_items",
  "already_answered",
  "duplicate_name",
  "reserved_list",
  "invalid_key",
  "no_key",
  "sync_running",
  "invalid_level",
  "name_taken",
  "invalid_provider",
  "provider_in_use",
  "no_ai_provider",
  "speech_not_assigned",
  "speech_auth",
  "speech_unsupported",
  "speech_rate_limited",
  "speech_timeout",
  "speech_unreachable",
  "speech_rejected",
  "speech_failed",
  "duplicate_mined_sentence",
  "invalid_text",
  "invalid_source",
  "invalid_targets",
  "too_many_targets",
  "unknown_entry",
  "snapshot_not_webp",
  "snapshot_too_wide",
  "snapshot_too_large",
  "voice_clip_not_opus",
  "voice_clip_too_long",
  "voice_clip_too_large",
  "translation_not_assigned",
  "translation_auth",
  "translation_unsupported",
  "translation_rate_limited",
  "translation_timeout",
  "translation_unreachable",
  "translation_rejected",
  "translation_failed",
  "ocr_not_assigned",
  "ocr_auth",
  "ocr_unsupported",
  "ocr_rate_limited",
  "ocr_timeout",
  "ocr_unreachable",
  "ocr_rejected",
  "ocr_failed",
  "invalid_device_token",
  "insufficient_scope",
] as const;

export type ServerErrorCode = (typeof ERROR_CODES)[number];

/** code → table entry. Filled exhaustively; TS flags a missing code at build. */
const ERROR_STRINGS: Record<ServerErrorCode, StringKey> = {
  bad_request: "errors.bad_request",
  internal: "errors.internal",
  unauthorized: "errors.unauthorized",
  invalid_credentials: "errors.invalid_credentials",
  too_many_attempts: "errors.too_many_attempts",
  payload_too_large: "errors.payload_too_large",
  not_found: "errors.not_found",
  invalid_settings: "errors.invalid_settings",
  invalid_rating: "errors.invalid_rating",
  story_not_ready: "errors.story_not_ready",
  invalid_question: "errors.invalid_question",
  invalid_answer: "errors.invalid_answer",
  invalid_input: "errors.invalid_input",
  invalid_threshold: "errors.invalid_threshold",
  invalid_preference: "errors.invalid_preference",
  invalid_timezone: "errors.invalid_timezone",
  generation_running: "errors.generation_running",
  no_story: "errors.no_story",
  practice_no_items: "errors.practice_no_items",
  kanji_detective_no_items: "errors.kanji_detective_no_items",
  synonym_showdown_no_items: "errors.synonym_showdown_no_items",
  listening_dictation_no_items: "errors.listening_dictation_no_items",
  mined_recall_no_items: "errors.mined_recall_no_items",
  particle_sprint_no_items: "errors.particle_sprint_no_items",
  meanwhile_no_items: "errors.meanwhile_no_items",
  already_answered: "errors.already_answered",
  duplicate_name: "errors.duplicate_name",
  reserved_list: "errors.reserved_list",
  invalid_key: "errors.invalid_key",
  no_key: "errors.no_key",
  sync_running: "errors.sync_running",
  invalid_level: "errors.invalid_level",
  name_taken: "errors.name_taken",
  invalid_provider: "errors.invalid_provider",
  provider_in_use: "errors.provider_in_use",
  no_ai_provider: "errors.no_ai_provider",
  speech_not_assigned: "errors.speech_not_assigned",
  speech_auth: "errors.speech_auth",
  speech_unsupported: "errors.speech_unsupported",
  speech_rate_limited: "errors.speech_rate_limited",
  speech_timeout: "errors.speech_timeout",
  speech_unreachable: "errors.speech_unreachable",
  speech_rejected: "errors.speech_rejected",
  speech_failed: "errors.speech_failed",
  duplicate_mined_sentence: "errors.duplicate_mined_sentence",
  invalid_text: "errors.invalid_text",
  invalid_source: "errors.invalid_source",
  invalid_targets: "errors.invalid_targets",
  too_many_targets: "errors.too_many_targets",
  unknown_entry: "errors.unknown_entry",
  snapshot_not_webp: "errors.snapshot_not_webp",
  snapshot_too_wide: "errors.snapshot_too_wide",
  snapshot_too_large: "errors.snapshot_too_large",
  voice_clip_not_opus: "errors.voice_clip_not_opus",
  voice_clip_too_long: "errors.voice_clip_too_long",
  voice_clip_too_large: "errors.voice_clip_too_large",
  translation_not_assigned: "errors.translation_not_assigned",
  translation_auth: "errors.translation_auth",
  translation_unsupported: "errors.translation_unsupported",
  translation_rate_limited: "errors.translation_rate_limited",
  translation_timeout: "errors.translation_timeout",
  translation_unreachable: "errors.translation_unreachable",
  translation_rejected: "errors.translation_rejected",
  translation_failed: "errors.translation_failed",
  ocr_not_assigned: "errors.ocr_not_assigned",
  ocr_auth: "errors.ocr_auth",
  ocr_unsupported: "errors.ocr_unsupported",
  ocr_rate_limited: "errors.ocr_rate_limited",
  ocr_timeout: "errors.ocr_timeout",
  ocr_unreachable: "errors.ocr_unreachable",
  ocr_rejected: "errors.ocr_rejected",
  ocr_failed: "errors.ocr_failed",
  invalid_device_token: "errors.invalid_device_token",
  insufficient_scope: "errors.insufficient_scope",
};

/**
 * The line for a failed request: English shows the server's own message;
 * Japanese shows the code's translated line, falling back to the server's
 * message for codes this table has never seen.
 */
export function errorMessage(
  lang: InterfaceLanguage,
  code: string | undefined | null,
  fallbackMessage: string,
): string {
  if (lang === "en" || code === undefined || code === null) return fallbackMessage;
  const table = ERROR_STRINGS as Record<string, StringKey | undefined>;
  // Only own properties are table rows: a code like "constructor" names an
  // Object.prototype member, not an entry (issue #125).
  const key = Object.hasOwn(table, code) ? table[code] : undefined;
  return key === undefined ? fallbackMessage : translatePlain(lang, key);
}

/** The `code` off an api-client error body, whatever the error type was narrowed to. */
export function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

/** The transport failure line: no response came back at all. */
export function failureText(lang: InterfaceLanguage): string {
  return translatePlain(lang, "errors.unreachable");
}

/** A failed request with nothing to show but its status: "Request failed (503)". */
export function httpFailureText(lang: InterfaceLanguage, status: number): string {
  return translatePlain(lang, "errors.failedStatus", { status });
}

/**
 * The exercise kinds the practice generator can put on the wire — every
 * member of the generated schema's `kind` union. The i18n test checks each
 * one has an entry, so a new generator kind fails CI until it is translated.
 */
export type ExerciseKind = PracticeExercise["kind"];

export const EXERCISE_KINDS: readonly ExerciseKind[] = ["recognition", "grammar_cloze", "verb_pair", "kanji_word", "confusable", "dictation", "mined_word", "particle"];

const EXERCISE_STRINGS: Record<ExerciseKind, StringKey> = {
  recognition: "exercise.recognition",
  grammar_cloze: "exercise.grammar_cloze",
  verb_pair: "exercise.verb_pair",
  kanji_word: "exercise.kanji_word",
  confusable: "exercise.confusable",
  dictation: "exercise.dictation",
  mined_word: "exercise.mined_word",
  particle: "exercise.particle",
};

/** The verb forms a Scene can want: the generated schema's `form` union. */
export type VerbForm = NonNullable<PracticeExercise["form"]>;

const VERB_FORM_STRINGS: Record<VerbForm, StringKey> = {
  plain_past: "practice.formPlainPast",
  plain_present: "practice.formPlainPresent",
};

/** The table entry for a Scene's verb form. */
export function verbFormKey(form: VerbForm): StringKey {
  return VERB_FORM_STRINGS[form];
}

/**
 * The table entry for an exercise kind, or null when the server sent a kind
 * this client has never seen. Screens that render visible copy through <T>
 * use this so the line keeps its furigana in ja-furigana; exerciseInstruction
 * stays the plain-text form (issue #125).
 */
export function exerciseInstructionKey(kind: ExerciseKind | string, step?: string): StringKey | null {
  // A kanji_word's second step asks for something else.
  if (kind === "kanji_word" && step === "meaning") return "exercise.kanji_word_meaning";
  const table = EXERCISE_STRINGS as Record<string, StringKey | undefined>;
  // Only own properties are table rows, never Object.prototype members.
  const key = Object.hasOwn(table, kind) ? table[kind] : undefined;
  return key ?? null;
}

/**
 * The instruction over an exercise: English keeps the server's own sentence
 * (what the Learner reads today), Japanese uses the translated line. An
 * unknown kind — a newer server than this client — falls back to the
 * server's message.
 */
export function exerciseInstruction(
  lang: InterfaceLanguage,
  kind: ExerciseKind | string,
  fallbackMessage: string,
  step?: string,
): string {
  if (lang === "en") return fallbackMessage;
  const key = exerciseInstructionKey(kind, step);
  return key === null ? fallbackMessage : translatePlain(lang, key);
}
