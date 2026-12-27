/**
 * The Practice Modes listed on the Practice screen, with the text each uses and
 * how its missed list reads. Shared by web and mobile.
 */
import { missedBlanks } from "./blankAnswer.ts";
import type { StringKey } from "./i18n/strings.ts";
import { missedKanjiWords } from "./kanjiDetective.ts";
import { missedDictation } from "./listeningDictation.ts";
import { missedMinedWords } from "./minedRecall.ts";
import { missedParticles } from "./particleSprint.ts";
import { missedPairs } from "./speedRun.ts";
import { missedExpressions } from "./synonymShowdown.ts";
import type { ExerciseView, PracticeMode } from "./usePractice.ts";

/** One line of a results screen's missed list. */
export interface MissedRow {
  key: string;
  japanese: string;
  /** Learning content, never translated. */
  english?: string;
}

export interface RunMode {
  mode: Exclude<PracticeMode, "focus">;
  name: StringKey;
  intro: StringKey;
  building: StringKey;
  complete: StringKey;
  missedHeading: StringKey;
  missed(exercises: readonly ExerciseView[]): MissedRow[];
}

export const PRACTICE_MODES: readonly RunMode[] = [
  {
    mode: "verb_pairs",
    name: "practice.speedRun",
    intro: "practice.speedRunIntro",
    building: "practice.speedRunBuilding",
    complete: "practice.speedRunComplete",
    missedHeading: "practice.speedRunMissed",
    missed: (exercises) =>
      missedPairs(exercises).map(({ intransitive, transitive }) => ({
        key: `${intransitive} ${transitive}`,
        japanese: `${intransitive} / ${transitive}`,
      })),
  },
  {
    mode: "kanji_detective",
    name: "practice.kanjiDetective",
    intro: "practice.kanjiDetectiveIntro",
    building: "practice.kanjiDetectiveBuilding",
    complete: "practice.kanjiDetectiveComplete",
    missedHeading: "practice.kanjiDetectiveMissed",
    missed: missedKanjiWords,
  },
  {
    mode: "synonym_showdown",
    name: "practice.synonymShowdown",
    intro: "practice.synonymShowdownIntro",
    building: "practice.synonymShowdownBuilding",
    complete: "practice.synonymShowdownComplete",
    missedHeading: "practice.synonymShowdownMissed",
    missed: missedExpressions,
  },
  {
    mode: "listening_dictation",
    name: "practice.listeningDictation",
    intro: "practice.listeningDictationIntro",
    building: "practice.listeningDictationBuilding",
    complete: "practice.listeningDictationComplete",
    missedHeading: "practice.listeningDictationMissed",
    missed: missedDictation,
  },
  {
    mode: "mined_recall",
    name: "practice.minedRecall",
    intro: "practice.minedRecallIntro",
    building: "practice.minedRecallBuilding",
    complete: "practice.minedRecallComplete",
    missedHeading: "practice.minedRecallMissed",
    missed: missedMinedWords,
  },
  {
    mode: "particle_sprint",
    name: "practice.particleSprint",
    intro: "practice.particleSprintIntro",
    building: "practice.particleSprintBuilding",
    complete: "practice.particleSprintComplete",
    missedHeading: "practice.particleSprintMissed",
    missed: missedParticles,
  },
  {
    mode: "meanwhile",
    name: "practice.meanwhile",
    intro: "practice.meanwhileIntro",
    building: "practice.meanwhileBuilding",
    complete: "practice.meanwhileComplete",
    missedHeading: "practice.meanwhileMissed",
    missed: (exercises) => missedBlanks(exercises, (feedback) => feedback.reason),
  },
];
