// The one place the front end touches Tauri. Everything else takes a `Bridge`, so tests give
// it fakes and no screen needs a running app.

import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";

import type {
  AudioState,
  CaptureView,
  CssBox,
  CssSize,
  SaveError,
  Settings,
  SettingsView,
  TokenChange,
  TrayLabels,
} from "./types.ts";

export type InvokeArgs = Record<string, unknown> | Uint8Array;

/** Tauri's `invoke`, narrowed to what the Scanner uses. Rejects with the Rust side's error. */
export type Invoke = (
  command: string,
  args?: InvokeArgs,
  options?: { headers?: Record<string, string> },
) => Promise<unknown>;

/** Listens for an event from Rust; resolves to the function that stops listening. */
export type Listen = <T>(event: string, handler: (payload: T) => void) => Promise<() => void>;

export interface Bridge {
  invoke: Invoke;
  listen: Listen;
}

export const tauriBridge: Bridge = {
  invoke: (command, args, options) =>
    tauriInvoke(command, args, options?.headers ? { headers: options.headers } : undefined),
  listen: async <T>(event: string, handler: (payload: T) => void) =>
    tauriListen<T>(event, (e) => handler(e.payload)),
};

/** Events the Rust side emits. */
export const EVENTS = {
  captureReady: "capture-ready",
  captureFailed: "capture-failed",
  settingsChanged: "settings-changed",
  overlayOpen: "overlay-open",
} as const;

/** The result of saving: the new view, or why it was refused. */
export type SaveResult = { ok: true; view: SettingsView } | { ok: false; error: SaveError };

function isSaveError(value: unknown): value is SaveError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    (value.kind === "invalid" || value.kind === "hotkey" || value.kind === "storage")
  );
}

/** Typed wrappers for the commands in commands.rs. */
export function createCommands(invoke: Invoke) {
  return {
    getSettings: () => invoke("get_settings") as Promise<SettingsView>,

    async saveSettings(settings: Settings, token: TokenChange): Promise<SaveResult> {
      try {
        const view = (await invoke("save_settings", { settings, token })) as SettingsView;
        return { ok: true, view };
      } catch (error) {
        if (isSaveError(error)) return { ok: false, error };
        return { ok: false, error: { kind: "storage", detail: error instanceof Error ? error.message : String(error) } };
      }
    },

    getCaptureView: () => invoke("get_capture_view") as Promise<CaptureView>,

    /** One of the last capture's pictures: the box as PNG, or the Snapshot as WebP. */
    async getCaptureImage(id: number, kind: "box" | "snapshot"): Promise<Uint8Array> {
      const bytes = (await invoke("get_capture_image", { id, kind })) as ArrayBuffer | Uint8Array;
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    },

    overlayCommit: (cssBox: CssBox, viewport: CssSize) =>
      invoke("overlay_commit", { cssBox, viewport }) as Promise<void>,
    overlayCancel: () => invoke("overlay_cancel") as Promise<void>,
    openSettings: () => invoke("open_settings") as Promise<void>,
    hideWindow: () => invoke("hide_window") as Promise<void>,
    setTrayLabels: (labels: TrayLabels) => invoke("set_tray_labels", { labels }) as Promise<void>,

    // Seam for the audio step: the buffer's switch. Today only the tray uses it.
    getAudioState: () => invoke("get_audio_state") as Promise<AudioState>,
    setAudioPaused: (paused: boolean) => invoke("set_audio_paused", { paused }) as Promise<AudioState>,
  };
}

export type Commands = ReturnType<typeof createCommands>;
