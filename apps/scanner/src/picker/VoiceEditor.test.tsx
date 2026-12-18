import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { App } from "../app/App.tsx";
import type { CaptureInfo, SettingsView } from "../ipc/types.ts";
import { fakeBridge, jsonReply, type InvokeCall } from "../test/fakeRust.ts";
import { audioInfo, silentAudio } from "../test/fixtures.ts";
import { respond } from "../test/fakeServer.ts";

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

function capture(over: Partial<CaptureInfo> = {}): CaptureInfo {
  return {
    id: 1,
    capturedAtMs: 1_700_000_000_000,
    boxWidth: 400,
    boxHeight: 80,
    snapshotWidth: 1280,
    snapshotHeight: 720,
    snapshotSource: "window",
    window: { title: "Some Game", process: "somegame" },
    audio: audioInfo(),
    ...over,
  };
}

interface Options {
  /** What encode_voice_clip does for a call. */
  encode?: (call: InvokeCall) => unknown;
}

function renderPicker(info: CaptureInfo, { encode }: Options = {}) {
  const fake = fakeBridge((call) => {
    switch (call.command) {
      case "get_settings":
        return SETTINGS;
      case "get_capture_view":
        return { capture: info, failure: null };
      case "get_capture_image":
        return new Uint8Array([1, 2, 3]);
      case "api_request":
        return respond(call, {});
      case "encode_voice_clip":
        if (encode) return encode(call);
        return new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
      default:
        return undefined;
    }
  });
  render(<App view="picker" bridge={fake.bridge} />);
  return fake;
}

function encodeCalls(fake: ReturnType<typeof renderPicker>) {
  return fake.invoke.calls.filter((call) => call.command === "encode_voice_clip").map((call) => call.args);
}

/**
 * Waits until the last cut is for `range`. The cut waits for the handles to rest (a quarter of
 * a second of real time), so on a loaded machine an earlier range can be cut on the way; only
 * where the handles came to rest matters, and nothing may be cut after it.
 */
async function expectFinalCut(fake: ReturnType<typeof renderPicker>, range: { id: number; startMs: number; endMs: number }) {
  await waitFor(() => expect(encodeCalls(fake).at(-1)).toEqual(range));
  const count = encodeCalls(fake).length;
  // The cut that came last is final: give a stray later one time to show up.
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(encodeCalls(fake)).toHaveLength(count);
}

async function editor() {
  return screen.findByTestId("voice-editor");
}

/** Gives the track a width, as a real layout would, so a pointer position means a time. */
function layoutTrack() {
  const track = screen.getByTestId("handle-start").parentElement!;
  track.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 96, width: 600, height: 96, x: 0, y: 0, toJSON: () => ({}) });
}

describe("the Voice Clip editor", () => {
  it("shows the waveform with the voice that was found selected, and its length", async () => {
    renderPicker(capture());
    await editor();
    expect(screen.getByRole("img", { name: "The sound just before the capture" })).toBeInTheDocument();
    const start = screen.getByRole("slider", { name: "Start of the clip" });
    const end = screen.getByRole("slider", { name: "End of the clip" });
    expect(start).toHaveAttribute("aria-valuenow", "10000");
    expect(end).toHaveAttribute("aria-valuenow", "12400");
    // The handles say how long before the capture they are: the sound is 30 s long.
    expect(start).toHaveAttribute("aria-valuetext", "20.0 s before");
    expect(end).toHaveAttribute("aria-valuetext", "17.6 s before");
    expect(screen.getByTestId("clip-length")).toHaveTextContent("2.4 s selected (15 s at most)");
    expect(screen.getByRole("checkbox", { name: "No audio" })).not.toBeChecked();
    expect(Number.parseFloat(screen.getByTestId("selection").style.left)).toBeCloseTo(33.33, 1);
  });

  it("cuts the clip once the handles have rested, and says so meanwhile", async () => {
    const fake = renderPicker(capture());
    await editor();
    expect(screen.getByTestId("clip-status")).toHaveTextContent("Preparing the clip…");
    expect(screen.getByRole("button", { name: "Play the clip" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Play the clip" })).toBeEnabled());
    expect(encodeCalls(fake)).toEqual([{ id: 1, startMs: 10_000, endMs: 12_400 }]);
    expect(screen.getByTestId("clip-status")).toBeEmptyDOMElement();
  });

  it("moves a handle with the arrow keys, a tenth of a second at a time", async () => {
    const fake = renderPicker(capture());
    await editor();
    const start = screen.getByRole("slider", { name: "Start of the clip" });
    const end = screen.getByRole("slider", { name: "End of the clip" });
    // All four presses in one go, so they are one move as far as the pause is concerned.
    fireEvent.keyDown(start, { key: "ArrowLeft" });
    fireEvent.keyDown(start, { key: "ArrowLeft" });
    fireEvent.keyDown(start, { key: "ArrowLeft" });
    fireEvent.keyDown(end, { key: "ArrowRight" });
    expect(start).toHaveAttribute("aria-valuenow", "9700");
    expect(screen.getByTestId("clip-length")).toHaveTextContent("2.8 s selected");
    expect(end).toHaveAttribute("aria-valuenow", "12500");
    // The cut is for where they came to rest.
    await expectFinalCut(fake, { id: 1, startMs: 9_700, endMs: 12_500 });
  });

  it("moves a second at a time with Shift, and to the ends with Home and End", async () => {
    renderPicker(capture());
    await editor();
    const start = screen.getByRole("slider", { name: "Start of the clip" });
    start.focus();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(start).toHaveAttribute("aria-valuenow", "9000");
    await userEvent.keyboard("{Home}");
    expect(start).toHaveAttribute("aria-valuenow", "0");
  });

  it("never lets the clip pass 15 seconds", async () => {
    renderPicker(capture());
    await editor();
    const end = screen.getByRole("slider", { name: "End of the clip" });
    end.focus();
    await userEvent.keyboard("{End}");
    expect(end).toHaveAttribute("aria-valuenow", "25000");
    expect(screen.getByTestId("clip-length")).toHaveTextContent("15.0 s selected");
    await userEvent.keyboard("{ArrowRight}");
    expect(end).toHaveAttribute("aria-valuenow", "25000");
  });

  it("never lets the handles cross", async () => {
    renderPicker(capture());
    await editor();
    const start = screen.getByRole("slider", { name: "Start of the clip" });
    start.focus();
    await userEvent.keyboard("{End}");
    expect(start).toHaveAttribute("aria-valuenow", "12300");
    expect(screen.getByRole("slider", { name: "End of the clip" })).toHaveAttribute("aria-valuenow", "12400");
  });

  it("moves a handle by dragging it", async () => {
    const fake = renderPicker(capture());
    await editor();
    layoutTrack();
    const end = screen.getByTestId("handle-end");
    fireEvent.pointerDown(end, { pointerId: 1, clientX: 248 });
    // 600 px for 30 s: 300 px is 15 s.
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 300 });
    expect(end).toHaveAttribute("aria-valuenow", "15000");
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 340 });
    expect(end).toHaveAttribute("aria-valuenow", "17000");
    fireEvent.pointerUp(end, { pointerId: 1 });
    // Moving the pointer after letting go does nothing.
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 500 });
    expect(end).toHaveAttribute("aria-valuenow", "17000");
    await expectFinalCut(fake, { id: 1, startMs: 10_000, endMs: 17_000 });
  });

  it("does not move a handle for a pointer that is only passing over it", async () => {
    renderPicker(capture());
    await editor();
    layoutTrack();
    const end = screen.getByTestId("handle-end");
    fireEvent.pointerMove(end, { pointerId: 1, clientX: 300 });
    expect(end).toHaveAttribute("aria-valuenow", "12400");
  });

  it("saves without a Voice Clip when No audio is on, and brings the clip back when it is off", async () => {
    const fake = renderPicker(capture());
    await editor();
    await waitFor(() => expect(screen.getByRole("button", { name: "Play the clip" })).toBeEnabled());
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    expect(screen.getByRole("checkbox", { name: "No audio" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Play the clip" })).toBeDisabled();
    expect(screen.queryByTestId("clip-length")).not.toBeInTheDocument();
    expect(screen.getByText("Save the sentence without a Voice Clip.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Play the clip" })).toBeEnabled());
    expect(screen.getByTestId("clip-length")).toHaveTextContent("2.4 s selected");
    expect(encodeCalls(fake).length).toBeGreaterThanOrEqual(1);
  });

  it("turns audio on when a handle is moved while No audio is on", async () => {
    renderPicker(capture());
    await editor();
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    screen.getByRole("slider", { name: "End of the clip" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("checkbox", { name: "No audio" })).not.toBeChecked();
    expect(screen.getByRole("slider", { name: "End of the clip" })).toHaveAttribute("aria-valuenow", "12500");
  });

  it("starts with No audio and a hint when no voice was found, and offers the last seconds", async () => {
    const fake = renderPicker(capture({ audio: audioInfo({ selection: null }) }));
    await editor();
    expect(screen.getByRole("checkbox", { name: "No audio" })).toBeChecked();
    expect(screen.getByTestId("no-voice")).toHaveTextContent("No voice was found in the last 30 seconds");
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(encodeCalls(fake)).toEqual([]);
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    expect(screen.getByRole("slider", { name: "Start of the clip" })).toHaveAttribute("aria-valuenow", "27000");
    expect(screen.getByRole("slider", { name: "End of the clip" })).toHaveAttribute("aria-valuenow", "30000");
    await waitFor(() => expect(encodeCalls(fake)).toEqual([{ id: 1, startMs: 27_000, endMs: 30_000 }]));
  });

  it("explains a paused buffer instead of showing a waveform", async () => {
    const fake = renderPicker(capture({ audio: silentAudio("paused") }));
    await editor();
    expect(screen.getByTestId("no-sound")).toHaveTextContent(/audio buffer is paused/);
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(encodeCalls(fake)).toEqual([]);
  });

  it("explains a missing audio device", async () => {
    renderPicker(capture({ audio: silentAudio("noDevice") }));
    await editor();
    expect(screen.getByTestId("no-sound")).toHaveTextContent(/No audio output device was found/);
  });

  it("explains a buffer that has recorded nothing yet", async () => {
    renderPicker(capture({ audio: silentAudio("recording") }));
    await editor();
    expect(screen.getByTestId("no-sound")).toHaveTextContent(/Nothing has been recorded yet/);
  });

  it("says when the clip could not be cut", async () => {
    renderPicker(capture(), {
      encode: () => {
        throw new Error("the audio encoder failed");
      },
    });
    await editor();
    await waitFor(() => expect(screen.getByTestId("clip-status")).toHaveTextContent("The clip could not be prepared: the audio encoder failed"));
    expect(screen.getByRole("button", { name: "Play the clip" })).toBeDisabled();
  });

  it("plays the clip that was cut, and stops it", async () => {
    renderPicker(capture());
    await editor();
    const play = await screen.findByRole("button", { name: "Play the clip" });
    await waitFor(() => expect(play).toBeEnabled());
    await userEvent.click(play);
    const audio = document.querySelector("audio")!;
    expect(audio.src).toMatch(/^blob:/);
    expect(await screen.findByRole("button", { name: "Stop" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByRole("button", { name: "Play the clip" })).toBeInTheDocument();
  });

  it("goes back to Play when the clip ends", async () => {
    renderPicker(capture());
    await editor();
    await waitFor(() => expect(screen.getByRole("button", { name: "Play the clip" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Play the clip" }));
    await screen.findByRole("button", { name: "Stop" });
    fireEvent.ended(document.querySelector("audio")!);
    expect(await screen.findByRole("button", { name: "Play the clip" })).toBeInTheDocument();
  });

  it("starts over for a new capture", async () => {
    const fake = renderPicker(capture());
    await editor();
    await waitFor(() => expect(fake.events.listenerCount("capture-ready")).toBe(1));
    fake.events.emit("capture-ready", capture({ id: 2, audio: audioInfo({ selection: { startMs: 5_000, endMs: 6_000 } }) }));
    await waitFor(() => expect(screen.getByRole("slider", { name: "Start of the clip" })).toHaveAttribute("aria-valuenow", "5000"));
    await waitFor(() => expect(encodeCalls(fake).at(-1)).toEqual({ id: 2, startMs: 5_000, endMs: 6_000 }));
  });

  it("is worded in Japanese for the Japanese Interface Language", async () => {
    const fake = fakeBridge((call) => {
      if (call.command === "get_settings") return { ...SETTINGS, settings: { ...SETTINGS.settings, interfaceLanguage: "ja" } };
      if (call.command === "get_capture_view") return { capture: capture(), failure: null };
      if (call.command === "get_capture_image") return new Uint8Array([1]);
      if (call.command === "api_request") return respond(call, { ocr: jsonReply(200, { text: "あ" }) });
      if (call.command === "encode_voice_clip") return new Uint8Array([1]);
      return undefined;
    });
    render(<App view="picker" bridge={fake.bridge} />);
    expect(await screen.findByRole("slider", { name: "クリップの開始位置" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "音声なし" })).toBeInTheDocument();
  });
});
