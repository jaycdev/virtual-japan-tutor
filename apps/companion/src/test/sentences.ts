// Mined Sentences as the server lists them, for tests.

import type { MinedSentence } from "@vjt/api-client";

export function minedSentence(overrides: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: "6f1d0c52-0000-4000-8000-000000000001",
    text: "毎日りんごを食べる。",
    source: "Test Game",
    targets: [{ entSeq: 1358280, spelling: "食べる" }],
    translation: "I eat an apple every day.",
    hasSnapshot: false,
    hasVoiceClip: false,
    createdAt: "2026-01-01T10:00:00Z",
    updatedAt: "2026-01-01T10:00:00Z",
    ...overrides,
  };
}

/** A page of the listing, as GET /mining/sentences answers. */
export function sentencePage(items: MinedSentence[], total = items.length) {
  return { items, total, limit: 200, offset: 0 };
}
