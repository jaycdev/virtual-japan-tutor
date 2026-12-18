import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../app/App.tsx";
import { BridgeProvider } from "../app/bridge.tsx";
import { SavedLanguage, SettingsViewProvider } from "../app/settingsView.tsx";
import type { CaptureInfo, CaptureView, SettingsView } from "../ipc/types.ts";
import { fakeBridge, jsonReply, type InvokeCall } from "../test/fakeRust.ts";
import { respond } from "../test/fakeServer.ts";
import { audioInfo } from "../test/fixtures.ts";
import type { PickerExtension, SaveContext } from "./extension.ts";
import { PickerView } from "./PickerView.tsx";

const SETTINGS: SettingsView = {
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

const CAPTURE: CaptureInfo = {
  id: 1,
  capturedAtMs: 1_700_000_000_000,
  boxWidth: 400,
  boxHeight: 80,
  snapshotWidth: 1280,
  snapshotHeight: 720,
  snapshotSource: "window",
  window: { title: "Some Game - Chapter 3", process: "somegame" },
  audio: audioInfo(),
};

interface Scenario {
  view?: CaptureView;
  /** What api_request answers to the OCR, or an error it rejects with. */
  ocr?: Uint8Array | { reject: unknown };
}

function bridgeFor({ view = { capture: CAPTURE, failure: null }, ocr = jsonReply(200, { text: "猫が好きです。" }) }: Scenario = {}) {
  return fakeBridge((call: InvokeCall) => {
    switch (call.command) {
      case "get_settings":
        return SETTINGS;
      case "get_capture_view":
        return view;
      case "get_capture_image":
        return new Uint8Array([1, 2, 3]);
      case "api_request":
        return respond(call, { ocr });
      case "encode_voice_clip":
        return new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
      case "set_tray_labels":
      case "open_settings":
        return undefined;
      default:
        throw new Error(`unexpected command ${call.command}`);
    }
  });
}

function renderPicker(scenario?: Scenario) {
  const fake = bridgeFor(scenario);
  render(<App view="picker" bridge={fake.bridge} />);
  return fake;
}

describe("the picker", () => {
  it("shows the window, the Snapshot and the text that was read, ready to correct", async () => {
    renderPicker();
    const box = await screen.findByRole("textbox");
    await waitFor(() => expect(box).toHaveValue("猫が好きです。"));
    expect(screen.getByTestId("window-title")).toHaveTextContent("Some Game - Chapter 3");
    expect(screen.getByTestId("window-process")).toHaveTextContent("somegame");
    expect(await screen.findByRole("img", { name: "Snapshot of Some Game - Chapter 3" })).toBeInTheDocument();
    expect(screen.queryByTestId("snapshot-fallback")).not.toBeInTheDocument();
  });

  it("sends the box picture, not the Snapshot, to be read", async () => {
    const { invoke } = renderPicker();
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("猫が好きです。"));
    const sent = invoke.calls.filter((call) => call.headers["x-vjt-path"] === "/mining/ocr");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers["x-vjt-path"]).toBe("/mining/ocr");
    expect(sent[0]!.headers["x-vjt-method"]).toBe("POST");
    const images = invoke.calls.filter((call) => call.command === "get_capture_image").map((call) => (call.args as { kind: string }).kind);
    expect(images.sort()).toEqual(["box", "snapshot"]);
  });

  it("lets the Learner correct the text", async () => {
    renderPicker();
    const box = await screen.findByRole("textbox");
    await waitFor(() => expect(box).toHaveValue("猫が好きです。"));
    await userEvent.clear(box);
    await userEvent.type(box, "犬が好きです。");
    expect(box).toHaveValue("犬が好きです。");
  });

  it("says when the Snapshot is only the box", async () => {
    renderPicker({ view: { capture: { ...CAPTURE, snapshotSource: "box" }, failure: null } });
    expect(await screen.findByTestId("snapshot-fallback")).toHaveTextContent(/could not be captured/i);
  });

  it("says when no window was under the box", async () => {
    renderPicker({ view: { capture: { ...CAPTURE, window: null, snapshotSource: "box" }, failure: null } });
    expect(await screen.findByText(/No window was found under the box/)).toBeInTheDocument();
  });

  it("explains an empty result and offers to read again", async () => {
    renderPicker({ ocr: jsonReply(200, { text: "  " }) });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/No text was found/));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Read the text again" })).toBeInTheDocument();
  });

  it("explains that no AI Provider is assigned", async () => {
    renderPicker({ ocr: jsonReply(409, { code: "ocr_not_assigned", message: "No provider for ocr" }) });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/No text-reading AI Provider is assigned/));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("textbox")).toBeEnabled();
  });

  it("explains a provider failure with the server message", async () => {
    renderPicker({ ocr: jsonReply(502, { code: "ocr_timeout", message: "The provider took too long" }) });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/The provider took too long/));
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("says when the Credential Manager would not give the token up, and offers the settings", async () => {
    renderPicker({ ocr: { reject: { kind: "tokenUnreadable", message: "access denied" } } });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent("Windows Credential Manager (access denied)"));
    expect(screen.getByRole("button", { name: "Open settings" })).toBeInTheDocument();
  });

  it("sends the Learner to the settings when the Scanner is not set up", async () => {
    const { invoke } = renderPicker({ ocr: { reject: { kind: "noToken" } } });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/Set the server address and the Device Token/));
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(invoke.calls.some((call) => call.command === "open_settings")).toBe(true);
  });

  it("says when the server did not accept the token", async () => {
    renderPicker({ ocr: jsonReply(401, { code: "unauthorized", message: "no" }) });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/did not accept the Device Token/));
    expect(screen.getByRole("button", { name: "Open settings" })).toBeInTheDocument();
  });

  it("says when the server cannot be reached", async () => {
    renderPicker({ ocr: { reject: { kind: "network", message: "refused" } } });
    await waitFor(() => expect(screen.getByTestId("reading-notice")).toHaveTextContent(/Cannot reach the server/));
  });

  it("reads again when asked, keeping what the Learner typed", async () => {
    const { invoke } = renderPicker({ ocr: jsonReply(200, { text: "" }) });
    const box = await screen.findByRole("textbox");
    await userEvent.type(box, "my own");
    await userEvent.click(await screen.findByRole("button", { name: "Read the text again" }));
    await waitFor(() => expect(invoke.calls.filter((call) => call.headers["x-vjt-path"] === "/mining/ocr")).toHaveLength(2));
    expect(box).toHaveValue("my own");
  });

  it("starts with an invitation when nothing has been captured", async () => {
    renderPicker({ view: { capture: null, failure: null } });
    expect(await screen.findByText(/Nothing has been captured yet. Press Ctrl\+Alt\+S/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("explains a repeat with no box drawn yet", async () => {
    renderPicker({ view: { capture: null, failure: { code: "noLastBox", detail: "" } } });
    expect(await screen.findByText(/There is no box to repeat yet/)).toBeInTheDocument();
  });

  it("explains a failed capture with its detail", async () => {
    renderPicker({ view: { capture: null, failure: { code: "captureFailed", detail: "access denied" } } });
    expect(await screen.findByText(/The screen could not be captured/)).toBeInTheDocument();
    expect(screen.getByText(/access denied/)).toBeInTheDocument();
  });

  it("follows a new capture when Rust announces one", async () => {
    const { events } = renderPicker({ view: { capture: null, failure: null } });
    await screen.findByText(/Nothing has been captured yet/);
    await waitFor(() => expect(events.listenerCount("capture-ready")).toBe(1));
    events.emit("capture-ready", { ...CAPTURE, id: 2, window: { title: "Another", process: "other" } });
    expect(await screen.findByTestId("window-title")).toHaveTextContent("Another");
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("猫が好きです。"));
  });

  it("follows a failure when Rust announces one", async () => {
    const { events } = renderPicker();
    await screen.findByRole("textbox");
    await waitFor(() => expect(events.listenerCount("capture-failed")).toBe(1));
    events.emit("capture-failed", { code: "captureFailed", detail: "gone" });
    expect(await screen.findByText(/The screen could not be captured/)).toBeInTheDocument();
  });

  it("stops listening when it closes", async () => {
    const fake = bridgeFor();
    const view = render(<App view="picker" bridge={fake.bridge} />);
    await screen.findByRole("textbox");
    await waitFor(() => expect(fake.events.listenerCount("capture-ready")).toBe(1));
    view.unmount();
    await waitFor(() => expect(fake.events.listenerCount("capture-ready")).toBe(0));
    expect(fake.events.listenerCount("capture-failed")).toBe(0);
  });

  it("speaks the Interface Language of the saved settings", async () => {
    const fake = fakeBridge((call) => {
      if (call.command === "get_settings") return { ...SETTINGS, settings: { ...SETTINGS.settings, interfaceLanguage: "ja" } };
      if (call.command === "get_capture_view") return { capture: null, failure: null };
      return undefined;
    });
    render(<App view="picker" bridge={fake.bridge} />);
    expect(await screen.findByText(/まだ何/)).toBeInTheDocument();
  });

  it("hands the capture and the picked words to an extension through the seam", async () => {
    const seen: SaveContext[] = [];
    const fake = bridgeFor();
    renderWith(fake, {
      render: (context) => {
        seen.push(context);
        return <p>extension for {context.result.captureId}</p>;
      },
    });
    expect(await screen.findByText("extension for 1")).toBeInTheDocument();
    await waitFor(() => expect(seen.at(-1)?.result.sentence).toBe("猫が好きです。"));
    const last = seen.at(-1)!;
    expect(last.result.ocrText).toBe("猫が好きです。");
    expect(last.result.window).toEqual(CAPTURE.window);
    expect(last.result.box.mime).toBe("image/png");
    expect(last.result.snapshot.mime).toBe("image/webp");
    expect(last.result.snapshot.width).toBe(1280);
    expect(last.targets).toEqual([]);
    expect(last.source).toBe("Some Game - Chapter 3");
    expect(last.saving).toBe(false);
  });

  it("puts the Voice Clip in the seam value once it is cut", async () => {
    const seen: SaveContext[] = [];
    const fake = bridgeFor();
    renderWith(fake, {
      render: (context) => {
        seen.push(context);
        return null;
      },
    });
    await waitFor(() => expect(seen.at(-1)?.result.voice.status).toBe("ready"));
    const voice = seen.at(-1)!.result.voice;
    expect(voice.status === "ready" && voice.clip).toEqual({
      bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53]),
      mime: "audio/ogg",
      durationMs: 2_400,
    });
    // On the way there it said so, and never offered a clip that had not been cut.
    expect(seen.some((context) => context.result.voice.status === "encoding")).toBe(true);
  });
});

function renderWith(fake: ReturnType<typeof bridgeFor>, extension: PickerExtension) {
  render(
    <BridgeProvider bridge={fake.bridge}>
      <SettingsViewProvider>
        <SavedLanguage>
          <PickerView extension={extension} />
        </SavedLanguage>
      </SettingsViewProvider>
    </BridgeProvider>,
  );
}
