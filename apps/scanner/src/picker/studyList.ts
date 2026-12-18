// The picker's "Add to a MaruMori Study List" option (GLOSSARY: Study List, ADR 0018) as plain
// functions: which choice the Learner starts with, and what the answer to adding the Target
// Words comes to. Pure, so the rules are tested without a window.

import type { MaruMoriStudyList, MinedSentenceTarget } from "@vjt/api-client";

import type { StudyListAddFailure, StudyListAddOutcome } from "../api/scannerApi.ts";
import type { StudyListChoice } from "../ipc/types.ts";

/** MaruMori's website; the only one the Scanner opens (opener.rs checks it again). */
const MARUMORI_SEARCH = "https://marumori.io/dictionary/search";

/** The option as it stands: ticked or not, and the key of the list chosen (empty for none). */
export type OptionState = StudyListChoice;

export const UNCHECKED: OptionState = { enabled: false, listKey: "" };

/**
 * The choice the picker shows, given the one the Learner made (or the one remembered) and the
 * lists MaruMori has now. A list that is no longer there is no choice at all: the box is
 * unticked and no list is chosen, until the Learner picks again.
 */
export function effectiveChoice(choice: OptionState, lists: readonly MaruMoriStudyList[]): OptionState {
  const listKey = lists.some((list) => list.key === choice.listKey) ? choice.listKey : "";
  return listKey === "" ? UNCHECKED : { enabled: choice.enabled, listKey };
}

/**
 * The choice after the Learner ticks or unticks the box. Ticking with no list chosen takes the
 * first list, so there is something to add to; unticking keeps the list for the next tick.
 */
export function withEnabled(current: OptionState, enabled: boolean, lists: readonly MaruMoriStudyList[]): OptionState {
  const listKey = current.listKey !== "" ? current.listKey : enabled ? (lists[0]?.key ?? "") : "";
  return { enabled: enabled && listKey !== "", listKey };
}

/** The list the Target Words go to, when the box is ticked and a list is chosen. */
export function selectedList(
  choice: OptionState,
  lists: readonly MaruMoriStudyList[],
): MaruMoriStudyList | null {
  if (!choice.enabled) return null;
  return lists.find((list) => list.key === choice.listKey) ?? null;
}

/** A Target Word that did not get onto the list, and where to open it on MaruMori. */
export interface StudyListProblem {
  entSeq: number;
  spelling: string;
  marumoriUrl: string;
  /** The add timed out or was not confirmed: MaruMori may have written the word. */
  maybeAdded: boolean;
}

export interface AdditionSummary {
  /** How many words are on the list now. */
  added: number;
  /** The words that are not, each with its link. */
  problems: StudyListProblem[];
  /** The call itself failed, so nothing is known about any word. */
  callFailed: boolean;
  /** Why the call failed, when it did. */
  failure: StudyListAddFailure | null;
}

/** MaruMori's dictionary search for a spelling: where a word can be found by hand. */
export function marumoriSearchUrl(spelling: string): string {
  return `${MARUMORI_SEARCH}?q=${encodeURIComponent(spelling)}`;
}

/**
 * What an answer comes to for the words that were sent. A word the answer says nothing about
 * counts as not added (the server answers for every word, so this is only a safety net), and a
 * call that failed leaves every word to the Learner, with the dictionary search as its link.
 */
export function summarizeAddition(targets: readonly MinedSentenceTarget[], outcome: StudyListAddOutcome): AdditionSummary {
  if (outcome.kind !== "ok") {
    return {
      added: 0,
      callFailed: true,
      failure: outcome.reason,
      problems: targets.map((target) => ({
        entSeq: target.entSeq,
        spelling: target.spelling,
        marumoriUrl: marumoriSearchUrl(target.spelling),
        maybeAdded: false,
      })),
    };
  }
  let added = 0;
  const problems: StudyListProblem[] = [];
  for (const target of targets) {
    const result = outcome.results.find((item) => item.entSeq === target.entSeq && item.spelling === target.spelling);
    if (result?.status === "added") {
      added += 1;
    } else {
      problems.push({
        entSeq: target.entSeq,
        spelling: target.spelling,
        marumoriUrl: result?.marumoriUrl || marumoriSearchUrl(target.spelling),
        maybeAdded: result?.status === "failed" && result.maybeAdded === true,
      });
    }
  }
  return { added, problems, callFailed: false, failure: null };
}

/** Adding the saved sentence's Target Words to the chosen list, as the picker shows it. */
export type Addition =
  | { status: "idle" }
  | { status: "adding"; listTitle: string }
  | ({ status: "done"; listTitle: string } & AdditionSummary);

export const IDLE_ADDITION: Addition = { status: "idle" };

/** The Learner has something to do or read: the picker must not put itself away. */
export function holdsPickerOpen(addition: Addition): boolean {
  return addition.status === "adding" || (addition.status === "done" && addition.problems.length > 0);
}

/**
 * One saved sentence's words being added. It belongs to the capture the sentence came from, but
 * outlives the editor of that capture: a new capture may replace the editor while the call is
 * still running, and what comes of it is still the Learner's to see.
 */
export interface AdditionEntry {
  id: number;
  captureId: number;
  /** The sentence the words came from, to say which one an earlier notice is about. */
  sentence: string;
  state: Addition;
}

/** An entry for a capture other than the one on screen that still needs the Learner's eyes. */
export function isEarlierNotice(entry: AdditionEntry, captureId: number): boolean {
  return entry.captureId !== captureId && holdsPickerOpen(entry.state);
}
