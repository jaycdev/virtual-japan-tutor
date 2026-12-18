// The seam for what a later step adds to saving a sentence. Issue #154 puts "Add to MaruMori
// Study List" here: a checkbox and a list chooser between the Source and the Save button, and
// a call once the Mined Sentence is saved. It is given what it needs and nothing of the
// picker's own state, so the picker does not change when it arrives.

import type { MinedSentence, MinedSentenceTarget } from "@vjt/api-client";
import type { ReactNode } from "react";

import type { CaptureResult } from "../capture/types.ts";

/** What is known while the Learner fills the picker in. */
export interface SaveContext {
  /** The capture as it stands now: the sentence, its pictures and the Voice Clip. */
  result: CaptureResult;
  /** The Target Words picked so far, in the order picked. */
  targets: MinedSentenceTarget[];
  /** The Source as it stands now. */
  source: string;
  /** A save is under way: controls should be disabled. */
  saving: boolean;
}

/** What the server kept, once it has. */
export interface SavedSentence {
  sentence: MinedSentence;
  /** True when it was merged into a sentence the Learner already had. */
  merged: boolean;
  /** The Target Words that were sent, to be added to a Study List. */
  targets: MinedSentenceTarget[];
}

export interface PickerExtension {
  /** Shown between the Source and the Save button. */
  render?(context: SaveContext): ReactNode;
  /**
   * Called once the server has the sentence (a new one or a merge). It must not throw: the
   * Mined Sentence is saved whatever happens here (ADR 0018), and anything that goes wrong is
   * the extension's to show. The picker closes itself a moment after saving, so an extension
   * that needs to keep the Learner's attention will need a way to hold it open.
   */
  afterSave?(saved: SavedSentence): void | Promise<void>;
}
