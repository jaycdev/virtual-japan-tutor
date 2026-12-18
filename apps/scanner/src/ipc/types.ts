// What the Rust side sends and takes (src-tauri/src), as the webviews see it. Keep these in step
// with settings.rs, state.rs, flow.rs, commands.rs and tray.rs; the field names are the
// camelCase serde produces.

import type { InterfaceLanguage } from "@vjt/core";

export interface Hotkeys {
  selectBox: string;
  repeatBox: string;
}

/** The settings file. The Device Token is not in it: it lives in Windows Credential Manager. */
export interface Settings {
  /** `http(s)://host[:port]`, or empty until set. */
  serverUrl: string;
  interfaceLanguage: InterfaceLanguage;
  hotkeys: Hotkeys;
  /** The output device whose sound is recorded, by its Windows id; empty is the default device. */
  audioDevice: string;
  /**
   * The Source the Learner chose for a program, by its lowercase process name: the Source's
   * default the next time a capture comes from that program. Only `remember_source` and
   * `forget_source` change it.
   */
  rememberedSources: Record<string, string>;
  /** What the picker's "Add to a MaruMori Study List" option was left at. Only `remember_study_list` changes it. */
  marumoriStudyList: StudyListChoice;
}

/** The picker's "Add to a MaruMori Study List" option as the Learner last left it. */
export interface StudyListChoice {
  /** The box was ticked. */
  enabled: boolean;
  /** MaruMori's key of the list chosen; empty when none was. */
  listKey: string;
}

/** What the settings window saves: everything but what the picker remembers. */
export type SettingsInput = Omit<Settings, "rememberedSources" | "marumoriStudyList">;

/** Why a hotkey is not registered, per hotkey; `null` means it is. */
export interface HotkeyStatus {
  selectBox: string | null;
  repeatBox: string | null;
}

export interface SettingsView {
  settings: Settings;
  /** Whether a Device Token is saved. The token itself never reaches a webview. */
  hasToken: boolean;
  /** Why the Credential Manager could not be read, when it could not (a token may be saved). */
  tokenError: string | null;
  hotkeyStatus: HotkeyStatus;
  /**
   * Why the settings file could not be read, when it could not. The settings shown are then
   * only the defaults, and saving is refused so the real file is left as it is.
   */
  loadError: string | null;
}

/** What to do with the saved Device Token when saving. */
export type TokenChange = { kind: "keep" } | { kind: "set"; value: string } | { kind: "clear" };

export type UrlIssue = "notHttp" | "noHost" | "hasCredentials" | "hasQueryOrFragment";
export type HotkeyIssue = "empty" | "needsModifier" | "noKey" | "twoKeys" | "unknownKey" | "repeatedModifier";

export type SettingsIssue =
  | { field: "serverUrl"; reason: UrlIssue }
  | { field: "selectHotkey"; reason: HotkeyIssue }
  | { field: "repeatHotkey"; reason: HotkeyIssue }
  | { field: "sameHotkeys" }
  /** The address changed while the saved token was kept: it has to be entered again. */
  | { field: "tokenNeeded" };

export type SaveError =
  | { kind: "invalid"; detail: SettingsIssue[] }
  /** Windows would not register a hotkey; nothing was saved. */
  | { kind: "hotkey"; detail: HotkeyStatus }
  | { kind: "storage"; detail: string };

export type SnapshotSource = "window" | "box";

export interface WindowMeta {
  title: string;
  /** The program's file name without ".exe". */
  process: string;
}

/** What the audio buffer is doing. */
export type AudioStatus = "recording" | "paused" | "noDevice";

/** A range of a capture's sound, in milliseconds from the start of the sound. */
export interface VoiceRange {
  startMs: number;
  endMs: number;
}

/** What the picker is told about a capture's sound (audio/mod.rs `AudioInfo`). */
export interface AudioInfo {
  /** The buffer's state at the capture; says why there may be no sound. */
  status: AudioStatus;
  /** How much sound was frozen, up to 30 s. */
  durationMs: number;
  /** The waveform: peaks from 0 to 255 evenly across the whole duration; empty without sound. */
  peaks: number[];
  /** The stretch of voice found, or `null` when nothing sounds like voice. */
  selection: VoiceRange | null;
}

/** What the picker is told about a capture; the pictures are fetched apart as bytes. */
export interface CaptureInfo {
  id: number;
  capturedAtMs: number;
  boxWidth: number;
  boxHeight: number;
  snapshotWidth: number;
  snapshotHeight: number;
  snapshotSource: SnapshotSource;
  window: WindowMeta | null;
  audio: AudioInfo;
}

export interface CaptureFailure {
  code: "noLastBox" | "captureFailed";
  detail: string;
}

export interface CaptureView {
  capture: CaptureInfo | null;
  failure: CaptureFailure | null;
}

export interface TrayLabels {
  tooltip: string;
  tooltipPaused: string;
  tooltipNoDevice: string;
  settings: string;
  lastCapture: string;
  pauseAudio: string;
  resumeAudio: string;
  quit: string;
}

/** A box in CSS pixels from the overlay's top-left corner. */
export interface CssBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CssSize {
  width: number;
  height: number;
}

export interface AudioState {
  paused: boolean;
  status: AudioStatus;
}

/** An output device that can be recorded. */
export interface AudioDevice {
  id: string;
  name: string;
  /** Whether Windows plays through it by default now. */
  isDefault: boolean;
}

/** The error `api_request` rejects with (http.rs `ApiError`). */
export type ApiErrorPayload =
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  /** The Credential Manager would not give the token up; not the same as having none. */
  | { kind: "tokenUnreadable"; message: string }
  | { kind: "badRequest"; message: string }
  | { kind: "network"; message: string };
