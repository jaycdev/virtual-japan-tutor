import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App, viewFromSearch } from "../app/App.tsx";
import type { AudioDevice, AudioState, SaveError, SettingsView } from "../ipc/types.ts";
import { fakeBridge, jsonReply, type InvokeCall } from "../test/fakeRust.ts";

const CONFIGURED: SettingsView = {
  settings: {
    serverUrl: "http://nas:8080",
    interfaceLanguage: "en",
    hotkeys: { selectBox: "Ctrl+Alt+S", repeatBox: "Ctrl+Alt+D" },
    audioDevice: "",
    rememberedSources: {},
    marumoriStudyList: { enabled: false, listKey: "" },
  },
  hasToken: true,
  tokenError: null,
  loadError: null,
  hotkeyStatus: { selectBox: null, repeatBox: null },
};

const FRESH: SettingsView = {
  settings: { ...CONFIGURED.settings, serverUrl: "" },
  hasToken: false,
  tokenError: null,
  loadError: null,
  hotkeyStatus: { selectBox: null, repeatBox: null },
};

interface Options {
  view?: SettingsView;
  /** What save_settings does: the new view, or the error it rejects with. */
  save?: (call: InvokeCall) => unknown;
  /** What api_request answers. */
  api?: Uint8Array | { reject: unknown };
  audio?: AudioState;
  devices?: AudioDevice[];
}

const HEADSET: AudioDevice = { id: "{0.0.0.0}.{headset}", name: "Headset (USB Audio)", isDefault: false };
const SPEAKERS: AudioDevice = { id: "{0.0.0.0}.{speakers}", name: "Speakers (Realtek)", isDefault: true };

function renderSettings({
  view = CONFIGURED,
  save,
  api = jsonReply(200, []),
  audio = { paused: false, status: "recording" },
  devices = [SPEAKERS, HEADSET],
}: Options = {}) {
  const fake = fakeBridge((call) => {
    switch (call.command) {
      case "get_settings":
        return view;
      case "get_audio_state":
        return audio;
      case "list_audio_devices":
        return devices;
      case "set_audio_paused":
        return { ...audio, paused: (call.args as { paused: boolean }).paused };
      case "save_settings":
        return save ? save(call) : { ...view, settings: (call.args as { settings: SettingsView["settings"] }).settings };
      case "api_request":
        if (api instanceof Uint8Array) return api;
        throw api.reject;
      default:
        return undefined;
    }
  });
  render(<App view="settings" bridge={fake.bridge} />);
  return fake;
}

function called(fake: ReturnType<typeof renderSettings>, name: string) {
  return fake.invoke.calls.filter((call) => call.command === name);
}

async function ready() {
  return screen.findByRole("heading", { name: "Scanner settings" });
}

describe("which window opens", () => {
  it("reads it from the address", () => {
    expect(viewFromSearch("?view=overlay")).toBe("overlay");
    expect(viewFromSearch("?view=picker")).toBe("picker");
    expect(viewFromSearch("?view=settings")).toBe("settings");
    expect(viewFromSearch("")).toBe("settings");
    expect(viewFromSearch("?view=bogus")).toBe("settings");
  });
});

describe("the settings window", () => {
  it("shows the saved settings and never the token", async () => {
    renderSettings();
    await ready();
    expect(screen.getByLabelText("Server address")).toHaveValue("http://nas:8080");
    expect(screen.getByLabelText("Device Token")).toHaveValue("");
    expect(screen.getByText(/A token is saved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Draw a box/ })).toHaveTextContent("Ctrl+Alt+S");
    expect(screen.getByRole("button", { name: /Capture the last box again/ })).toHaveTextContent("Ctrl+Alt+D");
    expect(screen.queryByText(/Enter the server address and paste a Device Token/)).toBeNull();
  });

  it("welcomes a first run", async () => {
    renderSettings({ view: FRESH });
    await ready();
    expect(screen.getByText(/Enter the server address and paste a Device Token/)).toBeInTheDocument();
    expect(screen.getByText(/No token is saved yet/)).toBeInTheDocument();
  });

  it("saves the settings and a pasted token, then forgets the token from the form", async () => {
    const fake = renderSettings({ view: FRESH });
    await ready();
    await userEvent.type(screen.getByLabelText("Server address"), "HTTP://Nas:8080/");
    await userEvent.type(screen.getByLabelText("Device Token"), "vjt_secret");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    // The settings window never sends the Sources or the Study List choice the picker remembers: Rust keeps its own.
    const { rememberedSources: _kept, marumoriStudyList: _choice, ...saved } = FRESH.settings;
    expect(called(fake, "save_settings")[0]!.args).toEqual({
      settings: { ...saved, serverUrl: "http://nas:8080" },
      token: { kind: "set", value: "vjt_secret" },
    });
    expect(screen.getByLabelText("Device Token")).toHaveValue("");
  });

  it("keeps the saved token unless told otherwise", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({ token: { kind: "keep" } });
  });

  it("removes the saved token when asked", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Remove the saved token" }));
    expect(screen.getByText("The saved token will be removed when you save.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({ token: { kind: "clear" } });
  });

  it("asks for the token again when the address moves and the saved token is kept", async () => {
    const fake = renderSettings();
    await ready();
    const field = screen.getByLabelText("Server address");
    await userEvent.clear(field);
    await userEvent.type(field, "http://other:9090");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/paste its Device Token again/)).toBeInTheDocument();
    expect(screen.getByLabelText("Device Token").getAttribute("aria-invalid")).toBe("true");
    expect(called(fake, "save_settings")).toHaveLength(0);
    // Pasting the token for the new address is what lets it through.
    await userEvent.type(screen.getByLabelText("Device Token"), "vjt_other");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({
      settings: { serverUrl: "http://other:9090" },
      token: { kind: "set", value: "vjt_other" },
    });
  });

  it("shows Rust's refusal to carry the token to another address", async () => {
    const error: SaveError = { kind: "invalid", detail: [{ field: "tokenNeeded" }] };
    renderSettings({
      save: () => {
        throw error;
      },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/paste its Device Token again/)).toBeInTheDocument();
  });

  it("says plainly that the settings file could not be read, and is no first run", async () => {
    renderSettings({
      view: { ...FRESH, loadError: "Access is denied. (os error 5)" },
    });
    await ready();
    expect(screen.getByTestId("settings-unreadable")).toHaveTextContent("could not be read (Access is denied");
    expect(screen.queryByText(/Enter the server address and paste a Device Token/)).toBeNull();
  });

  it("says when the saved token could not be read from the Credential Manager", async () => {
    renderSettings({ view: { ...CONFIGURED, tokenError: "the credential store failed" } });
    await ready();
    expect(screen.getByTestId("token-unreadable")).toHaveTextContent(/could not be read from Windows Credential Manager/);
  });

  it("names a badly written address next to its field and saves nothing", async () => {
    const fake = renderSettings();
    await ready();
    const field = screen.getByLabelText("Server address");
    await userEvent.clear(field);
    await userEvent.type(field, "nas:8080");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter an address that starts with http:// or https://.")).toBeInTheDocument();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(called(fake, "save_settings")).toHaveLength(0);
  });

  it("changes a hotkey by recording the keys", async () => {
    const fake = renderSettings();
    await ready();
    const button = screen.getByRole("button", { name: /Draw a box/ });
    await userEvent.click(button);
    expect(button).toHaveTextContent("Press the new keys");
    fireEvent.keyDown(button, { code: "KeyQ", key: "q", ctrlKey: true, altKey: true });
    expect(button).toHaveTextContent("Ctrl+Alt+Q");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({
      settings: { hotkeys: { selectBox: "Ctrl+Alt+Q", repeatBox: "Ctrl+Alt+D" } },
    });
  });

  it("waits for a key while only modifiers are held, and Esc stops recording", async () => {
    renderSettings();
    await ready();
    const button = screen.getByRole("button", { name: /Draw a box/ });
    await userEvent.click(button);
    fireEvent.keyDown(button, { code: "ControlLeft", key: "Control", ctrlKey: true });
    expect(button).toHaveTextContent("Press the new keys");
    fireEvent.keyDown(button, { code: "Escape", key: "Escape" });
    expect(button).toHaveTextContent("Ctrl+Alt+S");
  });

  it("refuses two hotkeys that are the same", async () => {
    const fake = renderSettings();
    await ready();
    const button = screen.getByRole("button", { name: /Capture the last box again/ });
    await userEvent.click(button);
    fireEvent.keyDown(button, { code: "KeyS", key: "s", ctrlKey: true, altKey: true });
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("The two hotkeys must be different.")).toBeInTheDocument();
    expect(called(fake, "save_settings")).toHaveLength(0);
  });

  it("says plainly when Windows would not register a hotkey", async () => {
    const error: SaveError = { kind: "hotkey", detail: { selectBox: "taken", repeatBox: null } };
    renderSettings({
      save: () => {
        throw error;
      },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/Ctrl\+Alt\+S could not be registered/)).toBeInTheDocument();
    expect(screen.queryByText("Settings saved.")).toBeNull();
  });

  it("warns at the top when a saved hotkey is not active", async () => {
    renderSettings({ view: { ...CONFIGURED, hotkeyStatus: { selectBox: null, repeatBox: "taken" } } });
    await ready();
    expect(screen.getByRole("alert")).toHaveTextContent(/Ctrl\+Alt\+D is not active/);
  });

  it("shows a storage failure", async () => {
    renderSettings({
      save: () => {
        throw { kind: "storage", detail: "disk full" } satisfies SaveError;
      },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/Could not save the settings: disk full/)).toBeInTheDocument();
  });

  it("saves a different Interface Language of its own", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.selectOptions(screen.getByLabelText("Interface language"), "ja-furigana");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({ settings: { interfaceLanguage: "ja-furigana" } });
  });

  it("pushes the tray words to Rust in the saved language", async () => {
    const fake = renderSettings();
    await ready();
    await waitFor(() => expect(called(fake, "set_tray_labels")).toHaveLength(1));
    expect(called(fake, "set_tray_labels")[0]!.args).toMatchObject({ labels: { settings: "Settings…", quit: "Quit" } });
  });

  it("closes by hiding the window", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(called(fake, "hide_window")).toHaveLength(1);
  });
});

describe("Test connection", () => {
  async function runTest() {
    await userEvent.click(screen.getByRole("button", { name: "Test connection" }));
    return screen.findByTestId("test-result");
  }

  it("says the token works", async () => {
    const fake = renderSettings();
    await ready();
    expect(await runTest()).toHaveTextContent("Connected. The Device Token works.");
    const request = called(fake, "api_request")[0]!;
    expect(request.headers["x-vjt-path"]).toBe("/mining/sources");
    expect(request.headers["x-vjt-base-url"]).toBe("http://nas:8080");
    expect(request.headers["x-vjt-token"]).toBeUndefined();
  });

  it("tests the token pasted but not yet saved, without saving it", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.type(screen.getByLabelText("Device Token"), "vjt_new");
    await runTest();
    expect(called(fake, "api_request")[0]!.headers["x-vjt-token"]).toBe("vjt_new");
    expect(called(fake, "save_settings")).toHaveLength(0);
  });

  it("asks for an address before sending anything", async () => {
    const fake = renderSettings({ view: FRESH });
    await ready();
    expect(await runTest()).toHaveTextContent("Enter the server address first.");
    expect(called(fake, "api_request")).toHaveLength(0);
  });

  it("asks for a token before sending anything", async () => {
    const fake = renderSettings({ view: { ...FRESH, settings: CONFIGURED.settings } });
    await ready();
    expect(await runTest()).toHaveTextContent("Paste a Device Token first.");
    expect(called(fake, "api_request")).toHaveLength(0);
  });

  it("says when the server did not accept the token", async () => {
    renderSettings({ api: jsonReply(401, { code: "unauthorized", message: "no" }) });
    await ready();
    expect(await runTest()).toHaveTextContent(/did not accept this token/);
  });

  it("says when the token has no Mining scope", async () => {
    renderSettings({ api: jsonReply(403, { code: "forbidden", message: "no" }) });
    await ready();
    expect(await runTest()).toHaveTextContent(/cannot be used for Mining/);
  });

  it("says when the address is not the server", async () => {
    renderSettings({ api: jsonReply(404, { message: "not found" }) });
    await ready();
    expect(await runTest()).toHaveTextContent(/does not look like a Virtual Japan Tutor server \(status 404\)/);
  });

  it("says when the server cannot be reached", async () => {
    renderSettings({ api: { reject: { kind: "network", message: "refused" } } });
    await ready();
    const result = await runTest();
    expect(within(result).getByText(/Cannot reach the server/)).toBeInTheDocument();
  });
});

describe("the audio section", () => {
  it("says the buffer is recording and lists the output devices", async () => {
    renderSettings();
    await ready();
    expect(await screen.findByText(/Recording: the last 30 seconds of sound are kept/)).toBeInTheDocument();
    const select = screen.getByLabelText("Output device to record");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Default output device",
      "Speakers (Realtek)",
      "Headset (USB Audio)",
    ]);
    expect(select).toHaveValue("");
  });

  it("says when the buffer is paused and offers to resume it", async () => {
    const fake = renderSettings({ audio: { paused: true, status: "paused" } });
    await ready();
    expect(await screen.findByText(/Paused. No sound is kept until you resume/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(called(fake, "set_audio_paused")[0]!.args).toEqual({ paused: false });
  });

  it("pauses the buffer from the settings too", async () => {
    const fake = renderSettings();
    await ready();
    await userEvent.click(await screen.findByRole("button", { name: "Pause" }));
    expect(called(fake, "set_audio_paused")[0]!.args).toEqual({ paused: true });
  });

  it("warns when there is no output device", async () => {
    renderSettings({ audio: { paused: false, status: "noDevice" }, devices: [] });
    await ready();
    expect(await screen.findByTestId("audio-status")).toHaveTextContent(/No audio output device found/);
  });

  it("follows the buffer when the recorder finds or loses a device", async () => {
    const fake = renderSettings({ audio: { paused: false, status: "noDevice" } });
    await ready();
    await screen.findByText(/No audio output device found/);
    await waitFor(() => expect(fake.events.listenerCount("audio-state")).toBe(1));
    fake.events.emit("audio-state", { paused: false, status: "recording" });
    expect(await screen.findByText(/Recording: the last 30 seconds/)).toBeInTheDocument();
  });

  it("saves the chosen device", async () => {
    const fake = renderSettings();
    await ready();
    const select = screen.getByLabelText("Output device to record");
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(3));
    await userEvent.selectOptions(select, HEADSET.id);
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({ settings: { audioDevice: HEADSET.id } });
  });

  it("keeps a saved device that is not connected selectable, and says so", async () => {
    renderSettings({ view: { ...CONFIGURED, settings: { ...CONFIGURED.settings, audioDevice: "{gone}" } } });
    await ready();
    const select = screen.getByLabelText("Output device to record");
    await waitFor(() => expect(within(select).getByRole("option", { name: "Saved device (not connected)" })).toBeInTheDocument());
    expect(select).toHaveValue("{gone}");
  });

  it("goes back to the default device", async () => {
    const fake = renderSettings({ view: { ...CONFIGURED, settings: { ...CONFIGURED.settings, audioDevice: HEADSET.id } } });
    await ready();
    const select = screen.getByLabelText("Output device to record");
    await waitFor(() => expect(select).toHaveValue(HEADSET.id));
    await userEvent.selectOptions(select, "");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByText("Settings saved.");
    expect(called(fake, "save_settings")[0]!.args).toMatchObject({ settings: { audioDevice: "" } });
  });
});
