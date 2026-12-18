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
}

/** Why a hotkey is not registered, per hotkey; `null` means it is. */
export interface HotkeyStatus {
  selectBox: string | null;
  repeatBox: string | null;
}

export interface SettingsView {
  settings: Settings;
  /** Whether a Device Token is saved. The token itself never reaches a webview. */
  hasToken: boolean;
  hotkeyStatus: HotkeyStatus;
}

/** What to do with the saved Device Token when saving. */
export type TokenChange = { kind: "keep" } | { kind: "set"; value: string } | { kind: "clear" };

export type UrlIssue = "notHttp" | "noHost" | "hasCredentials" | "hasQueryOrFragment";
export type HotkeyIssue = "empty" | "needsModifier" | "noKey" | "twoKeys" | "unknownKey" | "repeatedModifier";

export type SettingsIssue =
  | { field: "serverUrl"; reason: UrlIssue }
  | { field: "selectHotkey"; reason: HotkeyIssue }
  | { field: "repeatHotkey"; reason: HotkeyIssue }
  | { field: "sameHotkeys" };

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
}

/** The error `api_request` rejects with (http.rs `ApiError`). */
export type ApiErrorPayload =
  | { kind: "notConfigured" }
  | { kind: "noToken" }
  | { kind: "badRequest"; message: string }
  | { kind: "network"; message: string };
