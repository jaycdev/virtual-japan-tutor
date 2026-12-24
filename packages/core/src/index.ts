export { useHealth } from "./useHealth.ts";
export type { HealthState } from "./useHealth.ts";
export { useItemLists } from "./useItemLists.ts";
export type { ItemListsState, ItemListsView } from "./useItemLists.ts";
export { useAuth } from "./useAuth.ts";
export type { Auth, AuthState } from "./useAuth.ts";
export { useAiSettings } from "./useAiSettings.ts";
export type { ActionResult, AiSettings, AiSettingsState } from "./useAiSettings.ts";
export { useMarumori } from "./useMarumori.ts";
export type { MaruMori, MaruMoriRunsState, MaruMoriState, SyncOutcome } from "./useMarumori.ts";
export { usePractice } from "./usePractice.ts";
export type {
  AnswerFeedback,
  DictationView,
  MinedView,
  ParticleView,
  ExerciseView,
  KanjiWordView,
  ConfusableView,
  PracticeMode,
  PracticeView,
  SceneView,
} from "./usePractice.ts";
export { formatRunTime, longestStreak } from "./results.ts";
export { PRACTICE_MODES } from "./practiceModes.ts";
export type { MissedRow, RunMode } from "./practiceModes.ts";
export { readingVerdictLine } from "./kanjiDetective.ts";
export type { PracticeStep } from "./kanjiDetective.ts";
export { missedExpressions } from "./synonymShowdown.ts";
export { dictationVerdictLine, missedDictation, nextDictationClip } from "./listeningDictation.ts";
export { missedMinedWords } from "./minedRecall.ts";
export { missedParticles } from "./particleSprint.ts";
export { useDictationAudio } from "./useDictationAudio.ts";
export type { DictationAudio, DictationClip } from "./useDictationAudio.ts";
export { answerVerdictLine, fillBlank } from "./blankAnswer.ts";
export { missedPairs } from "./speedRun.ts";
export type { VerbPairWords } from "./speedRun.ts";
export { displayPrompt, practiceSeedForStory } from "./practiceText.ts";
export { fetchTodaysStory, useStory, useStorySettings, useTodaysStory } from "./useStory.ts";
export type { TodaysStoryState, TodaysStoryView } from "./useStory.ts";
export { useFocusSet } from "./useFocusSet.ts";
export type { FocusSetView } from "./useFocusSet.ts";
export { useStoryGeneration } from "./useStoryGeneration.ts";
export type { StoryGeneration, StoryGenerationState } from "./useStoryGeneration.ts";
export { useReadingSettings } from "./useReadingSettings.ts";
export type { ReadingSettingsState, ReadingSettingsView } from "./useReadingSettings.ts";
export type {
  StoryLibraryState,
  StoryQuestionView,
  StorySettingsState,
  StorySettingsView,
  StoryView,
} from "./useStory.ts";
export { useGrammar } from "./useGrammar.ts";
export type {
  GenerateOutcome,
  Grammar,
  GrammarDetailState,
  GrammarFilter,
  GrammarLevelFilter,
  GrammarListState,
} from "./useGrammar.ts";
export { useGrammarPoint } from "./useGrammarPoint.ts";
export type { GrammarPointRead, GrammarPointState } from "./useGrammarPoint.ts";
export { STARTING_LEVELS, useGrammarReview, useStartingLevel } from "./useOnboarding.ts";
export type {
  GrammarReview,
  GrammarReviewState,
  SetLevelOutcome,
  StartingLevel,
  StartingLevelHook,
  StartingLevelState,
} from "./useOnboarding.ts";
// Interface Language (issue #125): the typed string table, the furigana
// notation, and the provider that hands the language to every core sentence.
export {
  DEFAULT_INTERFACE_LANGUAGE,
  interfaceLanguageOptions,
  isJapanese,
  parseInterfaceLanguage,
} from "./i18n/language.ts";
export type { InterfaceLanguage, InterfaceLanguageOption } from "./i18n/language.ts";
export { strings } from "./i18n/strings.ts";
export type { StringKey } from "./i18n/strings.ts";
export { parseRuby, stripRuby } from "./i18n/ruby.ts";
export type { RubySegment, RubyText } from "./i18n/ruby.ts";
export { formatDateRuby } from "./i18n/dates.ts";
export { translate, translatePlain, pluralEn } from "./i18n/translate.ts";
export type { TranslateParams, EntryRef } from "./i18n/translate.ts";
export {
  ERROR_CODES,
  errorMessage,
  errorCode,
  EXERCISE_KINDS,
  exerciseInstruction,
  exerciseInstructionKey,
  verbFormKey,
  failureText,
  httpFailureText,
} from "./i18n/errorMessages.ts";
export type { ExerciseKind, ServerErrorCode, VerbForm } from "./i18n/errorMessages.ts";
export {
  InterfaceLanguageContext,
  InterfaceLanguageProvider,
  useInterfaceLanguage,
  useT,
} from "./i18n/context.ts";
export type {
  InterfaceLanguageContextValue,
  InterfaceLanguageProviderProps,
  InterfaceLanguageView,
  Translator,
} from "./i18n/context.ts";
export { decideLandingSetup, hasSetupSeen, markSetupSeen, SETUP_SEEN_KEY } from "./firstRun.ts";
export type { KeyValueStore, LandingSetupDecision } from "./firstRun.ts";
export { memoryTokenStorage } from "./tokenStorage.ts";
export type { TokenStorage } from "./tokenStorage.ts";
export { deviceTimezone, TIMEZONE_OPTIONS } from "./timezones.ts";
export {
  SETTINGS_SECTIONS,
  findSettingsSection,
  sectionBlurb,
  sectionBlurbKey,
  sectionTitle,
  sectionTitleKey,
} from "./settingsSections.ts";
export type { SettingsSection, StepSaveFn, StepSaveOutcome, StepSaveRegistrar } from "./settingsSections.ts";
export { probeServerHealth, PROBE_TIMEOUT_MS } from "./serverHealth.ts";
export type { FetchLike } from "./serverHealth.ts";
export {
  AI_TASK_KEYS,
  aiTaskLabel,
  EMPTY_PROVIDER_FORM,
  canSubmitProviderForm,
  isProviderFormTouched,
  providerCreateInput,
  providerFormFor,
  providerSummary,
  providerUpdateInput,
} from "./aiProviderForm.ts";
export type { ProviderForm } from "./aiProviderForm.ts";
export { ITEM_KIND_LABELS, ITEM_KINDS, isSavedList, itemKindLabel, itemListHint } from "./itemLists.ts";
export type { ItemKind } from "./itemLists.ts";
export {
  FURIGANA_LEVELS,
  grammarReviewPatternRuby,
  grammarReviewRuby,
  grammarReviewTailRuby,
  grammarReviewText,
  grammarUpdatedRuby,
  grammarUpdatedText,
  suggestionsFor,
  syncOutcomeRuby,
  syncOutcomeText,
  syncRunRuby,
  syncRunText,
} from "./settingsText.ts";
// The Story reader's pure logic, shared by the phone and the web reader (issue #77).
export * from "./reader/lookupMenu.ts";
export * from "./reader/marks.ts";
export * from "./reader/pin.ts";
export * from "./reader/furigana.ts";
export * from "./reader/sentences.ts";
export * from "./reader/pitch.ts";
export * from "./reader/glosses.ts";
export * from "./reader/partOfSpeech.ts";
export { useEntryLookup } from "./reader/useEntryLookup.ts";
export type { EntryLookup } from "./reader/useEntryLookup.ts";
export {
  formatInstant,
  formatInstantRuby,
  greetingFor,
  greetingRubyFor,
  learnerClock,
  learnerClockRuby,
  learnerGreetingRuby,
  localDayKey,
  normalizeTimezone,
  stillUnreadFrom,
  stillUnreadFromRuby,
} from "./learnerTime.ts";
export { FAILED_RUN_FALLBACK, todayCardPhase } from "./todayCard.ts";
export type { TodayCardPhase } from "./todayCard.ts";
export {
  genreLabel,
  genreRuby,
  originLabel,
  originRuby,
  progressLabel,
  progressStageKey,
  progressStageParams,
  stageLabel,
  storyCardMeta,
  storyCardMetaRuby,
  storyDate,
  storyDateRuby,
  storyMetaEn,
} from "./storyPresentation.ts";
export {
  createFocusLabelResolver,
  focusChipKey,
  focusChipLabel,
  focusKindWord,
  useFocusChipLabels,
} from "./focusLabels.ts";
export type { FocusChipLabel, FocusLabelResolver } from "./focusLabels.ts";
export {
  DEFAULT_READ_ALOUD_SPEED,
  READ_ALOUD_GAP_MS,
  READ_ALOUD_SPEEDS,
  READ_ALOUD_SPEED_STORAGE_KEY,
  nextReadAloudSpeed,
  parseReadAloudSpeed,
  useReadAloud,
} from "./reader/useReadAloud.ts";
export type {
  ReadAloudMode,
  ReadAloudOptions,
  ReadAloudPlayer,
  ReadAloudSpeed,
  ReadAloudState,
  ReadAloudStory,
  ReadAloudView,
} from "./reader/useReadAloud.ts";
// Mined Sentences in the Dictionary Entry (issue #151, ADR 0019): the listing
// for one word, the highlight, and the Snapshot and Voice Clip read on demand.
export { highlightTargets } from "./mining/highlight.ts";
export type { HighlightPart } from "./mining/highlight.ts";
export {
  MINED_SENTENCES_PREVIEW,
  MINED_SENTENCES_STEP,
  minedSentencesQuery,
  useMinedSentences,
} from "./mining/useMinedSentences.ts";
export type { MinedSentenceFilter, MinedSentencesRead, MinedSentencesState } from "./mining/useMinedSentences.ts";
export { useMinedSnapshot, useMinedVoiceClips, useReadAloudExclusion } from "./mining/useMinedMedia.ts";
export type {
  MinedSnapshotRead,
  MinedSnapshotState,
  ReadAloudAside,
  SnapshotHost,
  SnapshotUrl,
  VoiceClips,
  VoiceClipState,
} from "./mining/useMinedMedia.ts";
// The Mining Library (issue #151): the paged, filterable list with its actions,
// the Target Word picker's logic, and the words of the sentence being typed.
export {
  MINING_LIBRARY_PAGE_SIZE,
  TRANSLATION_REFETCH_DELAYS_MS,
  useMiningLibrary,
} from "./mining/useMiningLibrary.ts";
export type {
  MinedSourcesState,
  MiningFailure,
  MiningLibrary,
  MiningLibraryState,
  MiningResult,
  SaveSentenceInput,
} from "./mining/useMiningLibrary.ts";
export { TOKENIZE_DEBOUNCE_MS, useMiningTokens } from "./mining/useMiningTokens.ts";
export type { MiningTokensState } from "./mining/useMiningTokens.ts";
export {
  MAX_SENTENCE_LENGTH,
  MAX_SOURCE_LENGTH,
  buildSentenceForm,
  sentenceLength,
} from "./mining/sentenceForm.ts";
export type { SentenceFormInput } from "./mining/sentenceForm.ts";
export { MAX_TARGET_WORDS, canPick, isPicked, sameTarget, targetFor, togglePick, withoutTarget } from "./mining/targets.ts";
// Connected devices (issue #151, ADR 0021): the Device Token list, the one-time
// secret of a token just made, and the words for what a token can do.
export {
  COMPANION_ORIGIN_HEADER,
  COMPANION_SCOPES,
  COMPANION_SCRIPT_PATH,
  DEVICE_NAME_MAX_LENGTH,
  SCANNER_SCOPES,
  companionScriptUrl,
  companionWouldBeInsecure,
  deviceAbilityKeys,
  deviceDate,
  isCompanionToken,
  isValidDeviceName,
} from "./devices/deviceTokens.ts";
export { useDeviceTokens } from "./devices/useDeviceTokens.ts";
export type { CreatedDeviceToken, DeviceTokens, DeviceTokensState } from "./devices/useDeviceTokens.ts";
