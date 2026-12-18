// The picker as the Learner mines with it: the words of the sentence, the Target Words picked,
// the Source and what is remembered for the program, saving with the Snapshot and the Voice
// Clip, a duplicate, errors and the keyboard.

import type { MinedSentence } from "@vjt/api-client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SentenceFormInput } from "@vjt/core";

import type { createScannerApi } from "../api/scannerApi.ts";
import { BridgeProvider } from "../app/bridge.tsx";
import { SavedLanguage, SettingsViewProvider } from "../app/settingsView.tsx";
import type { CaptureInfo, CaptureView, SettingsView } from "../ipc/types.ts";
import { fakeBridge, jsonReply, packResponse, type InvokeCall } from "../test/fakeRust.ts";
import { readForm, respond, tokensOf, type PostedForm, type ServerScript } from "../test/fakeServer.ts";
import { audioInfo } from "../test/fixtures.ts";
import type { PickerExtension } from "./extension.ts";
import { PickerView } from "./PickerView.tsx";

// What the picker handed to the API to save. jsdom's Blob and FormData are not the platform's, so
// the bytes of the pictures and the clip cannot be read back off the wire here (scannerApi.test.ts
// reads them off a real multipart body); this is where they are checked.
const handed: SentenceFormInput[] = [];
vi.mock("../api/scannerApi.ts", async (importOriginal) => {
  const original = await importOriginal<{ createScannerApi: typeof createScannerApi }>();
  return {
    ...original,
    createScannerApi: (...args: Parameters<typeof createScannerApi>) => {
      const api = original.createScannerApi(...args);
      const save = api.saveSentence.bind(api);
      api.saveSentence = (input) => {
        handed.push(input);
        return save(input);
      };
      return api;
    },
  };
});
beforeEach(() => {
  handed.length = 0;
});

function bytesOf(blob: Blob | undefined): Promise<number[]> {
  return new Promise((resolve, reject) => {
    if (!blob) return resolve([]);
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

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
  window: { title: "Some Game - Chapter 3", process: "SomeGame" },
  audio: audioInfo(),
};

const OGG = new Uint8Array([0x4f, 0x67, 0x67, 0x53]);

function saved(over: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: "ms-1",
    text: "猫が好きです。",
    source: "Some Game - Chapter 3",
    targets: [{ entSeq: 1467640, spelling: "猫" }],
    translation: null,
    hasSnapshot: true,
    hasVoiceClip: true,
    createdAt: "2026-12-18T10:00:00Z",
    updatedAt: "2026-12-18T10:00:00Z",
    ...over,
  };
}

interface Setup {
  settings?: SettingsView;
  view?: CaptureView;
  script?: ServerScript;
  /** What encode_voice_clip does for a call. */
  encode?: (call: InvokeCall) => unknown;
  extension?: PickerExtension;
}

function setup({ settings = SETTINGS, view = { capture: CAPTURE, failure: null }, script = {}, encode, extension }: Setup = {}) {
  // Rust keeps the settings and tells every window when they change; so does this.
  let current = settings;
  const changeSources = (change: (sources: Record<string, string>) => void) => {
    const rememberedSources = { ...current.settings.rememberedSources };
    change(rememberedSources);
    current = { ...current, settings: { ...current.settings, rememberedSources } };
    fake.events.emit("settings-changed", current);
    return current;
  };
  const fake = fakeBridge((call) => {
    switch (call.command) {
      case "get_settings":
        return current;
      case "remember_source": {
        const { program, source } = call.args as { program: string; source: string };
        return changeSources((sources) => void (sources[program.toLowerCase()] = source));
      }
      case "forget_source": {
        const { program } = call.args as { program: string };
        return changeSources((sources) => void delete sources[program.toLowerCase()]);
      }
      case "get_capture_view":
        return view;
      case "get_capture_image":
        return new Uint8Array([1, 2, 3]);
      case "api_request":
        return respond(call, { save: () => jsonReply(201, saved()), ...script });
      case "encode_voice_clip":
        return encode ? encode(call) : OGG;
      default:
        // hide_window, open_settings, set_tray_labels.
        return undefined;
    }
  });
  render(
    <BridgeProvider bridge={fake.bridge}>
      <SettingsViewProvider>
        <SavedLanguage>
          <PickerView extension={extension} />
        </SavedLanguage>
      </SettingsViewProvider>
    </BridgeProvider>,
  );
  return fake;
}

const called = (fake: ReturnType<typeof setup>, command: string) => fake.invoke.calls.filter((call) => call.command === command);
const saves = (fake: ReturnType<typeof setup>) =>
  fake.invoke.calls.filter((call) => call.headers["x-vjt-path"] === "/mining/sentences" && call.headers["x-vjt-method"] === "POST");

/** Waits until the sentence is read and its words are on offer. */
async function ready() {
  await screen.findByRole("button", { name: "猫" });
}

const saveButton = () => screen.getByRole("button", { name: "Save" });
const sourceBox = () => screen.getByRole("combobox", { name: /^Source/ });

describe("the words of the sentence", () => {
  it("shows the sentence split by the server, the words with a dictionary entry as buttons", async () => {
    const fake = setup();
    await ready();
    expect(screen.getByRole("button", { name: "好き" })).toHaveAttribute("aria-pressed", "false");
    // Particles and punctuation are text, not buttons.
    expect(screen.queryByRole("button", { name: "が" })).not.toBeInTheDocument();
    const tokenize = fake.invoke.calls.filter((call) => call.headers["x-vjt-path"] === "/mining/tokenize");
    expect(tokenize).toHaveLength(1);
    expect(JSON.parse(new TextDecoder().decode(tokenize[0]!.args as Uint8Array))).toEqual({ text: "猫が好きです。" });
  });

  it("draws the reading above a word that needs one", async () => {
    setup();
    await ready();
    const sentence = screen.getByTestId("pick-sentence");
    expect(sentence.querySelectorAll("rt")).toHaveLength(2);
    expect(sentence.querySelector("rt")).toHaveTextContent("ねこ");
  });

  it("splits the sentence again when the Learner corrects it", async () => {
    const fake = setup();
    await ready();
    const box = screen.getByRole("textbox", { name: /Correct any mistakes/ });
    await userEvent.clear(box);
    await userEvent.type(box, "犬が好きです。");
    expect(await screen.findByRole("button", { name: "犬" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "猫" })).not.toBeInTheDocument();
    const asked = fake.invoke.calls
      .filter((call) => call.headers["x-vjt-path"] === "/mining/tokenize")
      .map((call) => (JSON.parse(new TextDecoder().decode(call.args as Uint8Array)) as { text: string }).text);
    expect(asked.at(-1)).toBe("犬が好きです。");
    // Typing is not asked about letter by letter: the text has to rest.
    expect(asked.length).toBeLessThan(7);
  });

  it("says why the words cannot be split when the server fails", async () => {
    setup({ script: { tokenize: () => jsonReply(500, { code: "internal", message: "tokenizer down" }) } });
    expect(await screen.findByText(/could not be split into words — tokenizer down/)).toBeInTheDocument();
  });

  it("offers no words until there is text", async () => {
    setup({ script: { ocr: jsonReply(200, { text: "" }) } });
    expect(await screen.findByText(/words of the sentence appear here/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "猫" })).not.toBeInTheDocument();
  });

  it("asks to shorten a sentence over 200 characters and splits nothing", async () => {
    const fake = setup();
    await ready();
    const long = "あ".repeat(201);
    fireEvent.change(screen.getByRole("textbox", { name: /Correct any mistakes/ }), { target: { value: long } });
    expect(await screen.findByTestId("too-long")).toHaveTextContent("201 characters");
    expect(screen.getByTestId("too-long")).toHaveTextContent("at most 200");
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "猫" })).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const asked = fake.invoke.calls.filter((call) => call.headers["x-vjt-path"] === "/mining/tokenize");
    expect(asked.every((call) => !new TextDecoder().decode(call.args as Uint8Array).includes(long))).toBe(true);
  });

  it("counts 200 characters outside the BMP as 200, like the server", async () => {
    setup();
    await ready();
    fireEvent.change(screen.getByRole("textbox", { name: /Correct any mistakes/ }), { target: { value: "𠮷".repeat(200) } });
    await waitFor(() => expect(screen.getByTestId("pick-sentence")).toBeInTheDocument());
    expect(screen.queryByTestId("too-long")).not.toBeInTheDocument();
  });
});

describe("picking Target Words", () => {
  it("starts with none and cannot save", async () => {
    setup();
    await ready();
    expect(screen.getByTestId("target-chips")).toHaveTextContent("No Target Words picked yet");
    expect(screen.getByText(/Pick at least one Target Word to save/)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("picks one or more words as chips and takes a word back with a second click", async () => {
    setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    const chips = screen.getByRole("list", { name: "Target Words" });
    expect(within(chips).getAllByRole("listitem").map((item) => item.textContent?.replace("×", ""))).toEqual(["猫", "好き"]);
    expect(screen.getByRole("button", { name: "猫" })).toHaveAttribute("aria-pressed", "true");
    expect(saveButton()).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    expect(within(chips).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "猫" })).toHaveAttribute("aria-pressed", "false");
  });

  it("takes a word back from its chip, even one the corrected text no longer holds", async () => {
    setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    const box = screen.getByRole("textbox", { name: /Correct any mistakes/ });
    await userEvent.clear(box);
    await userEvent.type(box, "犬が好きです。");
    await screen.findByRole("button", { name: "犬" });
    // 猫 is gone from the sentence but still picked.
    expect(screen.getByRole("list", { name: "Target Words" })).toHaveTextContent("猫");
    await userEvent.click(screen.getByRole("button", { name: "Remove the Target Word 猫" }));
    expect(screen.getByTestId("target-chips")).toHaveTextContent("No Target Words picked yet");
  });

  it("allows at most 50 and says so", async () => {
    const many = Array.from({ length: 51 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join("");
    setup({
      script: {
        ocr: jsonReply(200, { text: many }),
        tokenize: (text) =>
          jsonReply(200, {
            ja: text,
            tokens: Array.from(text).map((surface, i) => ({ surface, start: i, end: i + 1, tag: "known", showFurigana: false, entSeq: 100 + i })),
            phrases: [],
          }),
      },
    });
    const first = await screen.findByRole("button", { name: Array.from(many)[0]! });
    // One role query for all 51 words: a getByRole per click is quadratic in jsdom and
    // ran past the timeout on CI.
    const words = new Map(screen.getAllByRole("button").map((b) => [b.textContent, b]));
    for (const surface of Array.from(many).slice(0, 50)) fireEvent.click(words.get(surface)!);
    expect(screen.getByRole("list", { name: "Target Words" }).children).toHaveLength(50);
    expect(screen.getByText(/at most 50 Target Words/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: Array.from(many)[50]! })).toBeDisabled();
    // A picked word can still be put back.
    expect(first).toBeEnabled();
  });
});

describe("the Source", () => {
  it("starts as the window's title", async () => {
    setup();
    await ready();
    expect(sourceBox()).toHaveValue("Some Game - Chapter 3");
    expect(screen.getByText(/Starts as the window's title/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Forget/ })).not.toBeInTheDocument();
  });

  it("is empty when there was no window", async () => {
    setup({ view: { capture: { ...CAPTURE, window: null, snapshotSource: "box" }, failure: null } });
    await ready();
    expect(sourceBox()).toHaveValue("");
  });

  it("suggests the Sources the Learner already uses", async () => {
    setup({ script: { sources: jsonReply(200, [{ source: "Persona 5", count: 3 }, { source: "", count: 1 }, { source: "Steins;Gate", count: 1 }]) } });
    await ready();
    await waitFor(() => expect(document.querySelectorAll("datalist option")).toHaveLength(2));
    expect([...document.querySelectorAll("datalist option")].map((option) => option.getAttribute("value"))).toEqual(["Persona 5", "Steins;Gate"]);
    expect(sourceBox().getAttribute("list")).toBe(document.querySelector("datalist")!.id);
  });

  it("works without suggestions when the Sources cannot be read", async () => {
    setup({ script: { sources: { reject: { kind: "network", message: "down" } } } });
    await ready();
    expect(sourceBox()).toHaveValue("Some Game - Chapter 3");
    expect(document.querySelectorAll("datalist option")).toHaveLength(0);
  });

  it("starts as the Source remembered for this program, whatever the title says now", async () => {
    setup({ settings: { ...SETTINGS, settings: { ...SETTINGS.settings, rememberedSources: { somegame: "Some Game" } } } });
    await ready();
    await waitFor(() => expect(sourceBox()).toHaveValue("Some Game"));
    expect(screen.getByText(/Remembered for SomeGame/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Forget the Source remembered for SomeGame" })).toBeInTheDocument();
  });

  it("says that saving remembers a Source the Learner changed", async () => {
    setup();
    await ready();
    await userEvent.clear(sourceBox());
    await userEvent.type(sourceBox(), "Some Game");
    expect(screen.getByText(/Saving remembers this Source for SomeGame/)).toBeInTheDocument();
  });

  it("remembers a changed Source for the program once the sentence is saved, not before", async () => {
    const fake = setup();
    await ready();
    await userEvent.clear(sourceBox());
    await userEvent.type(sourceBox(), "Some Game");
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    expect(called(fake, "remember_source")).toHaveLength(0);
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    await waitFor(() => expect(called(fake, "remember_source")).toHaveLength(1));
    expect(called(fake, "remember_source")[0]!.args).toEqual({ program: "SomeGame", source: "Some Game" });
    expect(called(fake, "forget_source")).toHaveLength(0);
  });

  it("remembers nothing when the Source was left as it started", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    expect(called(fake, "remember_source")).toHaveLength(0);
    expect(called(fake, "forget_source")).toHaveLength(0);
  });

  it("remembers nothing for a sentence that was not saved", async () => {
    const fake = setup({ script: { save: () => jsonReply(400, { code: "invalid_text", message: "bad" }) } });
    await ready();
    await userEvent.clear(sourceBox());
    await userEvent.type(sourceBox(), "Other");
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("save-failure");
    expect(called(fake, "remember_source")).toHaveLength(0);
  });

  it("forgets the remembered Source when the Learner goes back to the window's title", async () => {
    const fake = setup({ settings: { ...SETTINGS, settings: { ...SETTINGS.settings, rememberedSources: { somegame: "Some Game" } } } });
    await ready();
    await waitFor(() => expect(sourceBox()).toHaveValue("Some Game"));
    await userEvent.clear(sourceBox());
    await userEvent.type(sourceBox(), "Some Game - Chapter 3");
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    await waitFor(() => expect(called(fake, "forget_source")).toHaveLength(1));
    expect(called(fake, "forget_source")[0]!.args).toEqual({ program: "SomeGame" });
  });

  it("lets the Learner forget a remembered Source, which brings the window's title back", async () => {
    const fake = setup({ settings: { ...SETTINGS, settings: { ...SETTINGS.settings, rememberedSources: { somegame: "Some Game" } } } });
    await waitFor(() => expect(sourceBox()).toHaveValue("Some Game"));
    await userEvent.click(screen.getByRole("button", { name: "Forget the Source remembered for SomeGame" }));
    expect(called(fake, "forget_source")[0]!.args).toEqual({ program: "SomeGame" });
    await waitFor(() => expect(sourceBox()).toHaveValue("Some Game - Chapter 3"));
  });

  it("refuses a Source over 100 characters", async () => {
    setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    fireEvent.change(sourceBox(), { target: { value: "出".repeat(101) } });
    expect(await screen.findByText("The Source must be at most 100 characters")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("is not carried over to the next capture", async () => {
    const fake = setup();
    await ready();
    await userEvent.clear(sourceBox());
    await userEvent.type(sourceBox(), "Edited");
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await waitFor(() => expect(fake.events.listenerCount("capture-ready")).toBe(1));
    fake.events.emit("capture-ready", { ...CAPTURE, id: 2, window: { title: "Another Game", process: "other" } });
    await waitFor(() => expect(sourceBox()).toHaveValue("Another Game"));
    await screen.findByRole("button", { name: "猫" });
    expect(screen.getByTestId("target-chips")).toHaveTextContent("No Target Words picked yet");
  });
});

describe("saving", () => {
  it("uploads the text, the Source, the Target Words, the Snapshot and the Voice Clip", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    await waitFor(() => expect(screen.getByTestId("voice-editor")).toBeInTheDocument());
    await waitFor(() => expect(called(fake, "encode_voice_clip")).toHaveLength(1));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");

    expect(saves(fake)).toHaveLength(1);
    const call = saves(fake)[0]!;
    expect(call.headers["x-vjt-content-type"]).toMatch(/^multipart\/form-data/);
    const sent = readForm(call);
    expect(sent.get("text")).toBe("猫が好きです。");
    expect(sent.get("source")).toBe("Some Game - Chapter 3");
    expect(JSON.parse(sent.get("targets")!)).toEqual([
      { entSeq: 1467640, spelling: "猫" },
      { entSeq: 1604890, spelling: "好き" },
    ]);
    // The flags travel as strings.
    expect(sent.get("merge")).toBe("false");
    expect(sent.get("replaceSnapshot")).toBe("false");
    expect(sent.get("replaceVoiceClip")).toBe("false");
    expect(sent.has("snapshot")).toBe(true);
    expect(sent.has("voiceClip")).toBe(true);
    expect(handed).toHaveLength(1);
    expect(handed[0]!.snapshot?.type).toBe("image/webp");
    expect(await bytesOf(handed[0]!.snapshot)).toEqual([1, 2, 3]);
    expect(handed[0]!.voiceClip?.type).toBe("audio/ogg");
    expect(await bytesOf(handed[0]!.voiceClip)).toEqual([...OGG]);
  });

  it("saves the corrected, trimmed text", async () => {
    const fake = setup();
    await ready();
    const box = screen.getByRole("textbox", { name: /Correct any mistakes/ });
    await userEvent.clear(box);
    await userEvent.type(box, "  猫が好き  ");
    await userEvent.click(await screen.findByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    expect(readForm(saves(fake)[0]!).get("text")).toBe("猫が好き");
  });

  it("sends no Voice Clip when the Learner chose no audio", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    const sent = readForm(saves(fake)[0]!);
    expect(sent.has("voiceClip")).toBe(false);
    expect(sent.has("snapshot")).toBe(true);
  });

  it("sends no Voice Clip when there was no sound", async () => {
    const fake = setup({ view: { capture: { ...CAPTURE, audio: { status: "paused", durationMs: 0, peaks: [], selection: null } }, failure: null } });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    expect(readForm(saves(fake)[0]!).has("voiceClip")).toBe(false);
  });

  it("waits for a Voice Clip that is still being cut, then sends it", async () => {
    let finish: (bytes: Uint8Array) => void = () => undefined;
    const pending = new Promise<Uint8Array>((resolve) => {
      finish = resolve;
    });
    const fake = setup({ encode: () => pending });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await waitFor(() => expect(called(fake, "encode_voice_clip")).toHaveLength(1));
    await userEvent.click(saveButton());
    expect(await screen.findByText("Waiting for the Voice Clip…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(saves(fake)).toHaveLength(0);

    finish(OGG);
    await screen.findByTestId("saved");
    const sent = readForm(saves(fake)[0]!);
    expect(sent.has("voiceClip")).toBe(true);
    expect(await bytesOf(handed[0]!.voiceClip)).toEqual([...OGG]);
  });

  it("will not save while the Voice Clip could not be made, and says what to do", async () => {
    const fake = setup({
      encode: () => {
        throw new Error("encoder failed");
      },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    expect(await screen.findByText(/The clip could not be prepared: encoder failed/)).toBeInTheDocument();
    expect(screen.getByText(/Fix the Voice Clip above, or choose "No audio", to save/)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    expect(saveButton()).toBeEnabled();
    expect(saves(fake)).toHaveLength(0);
  });

  it("confirms with the sentence and then puts the picker away", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    expect(await screen.findByTestId("saved")).toHaveTextContent("Saved: 猫が好きです。");
    // Nothing else stays in the way.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(called(fake, "hide_window")).toHaveLength(0);
    await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1));
  });

  it("can be closed at once from the confirmation", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(called(fake, "hide_window").length).toBeGreaterThanOrEqual(1);
  });

  it("starts over for the next capture after a save", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    await waitFor(() => expect(fake.events.listenerCount("capture-ready")).toBe(1));
    fake.events.emit("capture-ready", { ...CAPTURE, id: 2 });
    expect(await screen.findByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.queryByTestId("saved")).not.toBeInTheDocument();
  });
});

describe("a duplicate", () => {
  const duplicate = (over: Partial<MinedSentence> = {}) => ({
    save: (data: PostedForm) =>
      data.get("merge") === "true"
        ? jsonReply(200, saved({ targets: [{ entSeq: 1467640, spelling: "猫" }, { entSeq: 1604890, spelling: "好き" }] }))
        : jsonReply(409, { code: "duplicate_mined_sentence", message: "dup", existing: saved(over) }),
  });

  async function pickAndSave() {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    await userEvent.click(saveButton());
    return screen.findByTestId("duplicate-panel");
  }

  it("shows the sentence the server has and offers to merge or cancel", async () => {
    setup({ script: duplicate() });
    const panel = await pickAndSave();
    expect(within(panel).getByTestId("duplicate-existing")).toHaveTextContent("猫が好きです。");
    expect(panel).toHaveTextContent("Source: Some Game - Chapter 3");
    expect(panel).toHaveTextContent("Its Target Words: 猫");
    expect(within(panel).getByRole("button", { name: "Merge" })).toBeEnabled();
    expect(within(panel).getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.queryByTestId("saved")).not.toBeInTheDocument();
  });

  it("sends nothing more on Cancel and keeps everything the Learner entered", async () => {
    const fake = setup({ script: duplicate() });
    const panel = await pickAndSave();
    await userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("duplicate-panel")).not.toBeInTheDocument();
    expect(saves(fake)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "好き" })).toHaveAttribute("aria-pressed", "true");
    expect(saveButton()).toBeEnabled();
  });

  it("posts the same sentence again with merge on Merge, keeping the existing media by default", async () => {
    const fake = setup({ script: duplicate() });
    const panel = await pickAndSave();
    await userEvent.click(within(panel).getByRole("button", { name: "Merge" }));
    expect(await screen.findByTestId("saved")).toHaveTextContent("Merged into: 猫が好きです。");
    expect(saves(fake)).toHaveLength(2);
    const sent = readForm(saves(fake)[1]!);
    expect(sent.get("merge")).toBe("true");
    expect(sent.get("replaceSnapshot")).toBe("false");
    expect(sent.get("replaceVoiceClip")).toBe("false");
    expect(sent.get("text")).toBe("猫が好きです。");
    expect(JSON.parse(sent.get("targets")!)).toEqual([{ entSeq: 1604890, spelling: "好き" }]);
  });

  it("lets the Learner keep or replace the Snapshot and the Voice Clip when both have one", async () => {
    const fake = setup({ script: duplicate() });
    const panel = await pickAndSave();
    expect(within(panel).getByRole("radio", { name: "Keep the existing Snapshot" })).toBeChecked();
    expect(within(panel).getByRole("radio", { name: "Keep the existing Voice Clip" })).toBeChecked();
    await userEvent.click(within(panel).getByRole("radio", { name: "Use the new Snapshot" }));
    await userEvent.click(within(panel).getByRole("radio", { name: "Use the new Voice Clip" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Merge" }));
    await screen.findByTestId("saved");
    const sent = readForm(saves(fake)[1]!);
    expect(sent.get("replaceSnapshot")).toBe("true");
    expect(sent.get("replaceVoiceClip")).toBe("true");
    // The new media go up again with the merge, as the server may take them.
    expect(sent.has("snapshot")).toBe(true);
    expect(sent.has("voiceClip")).toBe(true);
  });

  it("asks only about what both have", async () => {
    setup({ script: duplicate({ hasVoiceClip: false }) });
    const panel = await pickAndSave();
    expect(within(panel).getByRole("radio", { name: "Keep the existing Snapshot" })).toBeInTheDocument();
    expect(within(panel).queryByRole("radio", { name: /Voice Clip/ })).not.toBeInTheDocument();
  });

  it("asks nothing about a Voice Clip the new save does not have", async () => {
    setup({ script: duplicate() });
    await ready();
    await userEvent.click(screen.getByRole("checkbox", { name: "No audio" }));
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    await userEvent.click(saveButton());
    const panel = await screen.findByTestId("duplicate-panel");
    expect(within(panel).queryByRole("radio", { name: /Voice Clip/ })).not.toBeInTheDocument();
  });

  it("drops the question when the Learner changes the words", async () => {
    setup({ script: duplicate() });
    await pickAndSave();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await waitFor(() => expect(screen.queryByTestId("duplicate-panel")).not.toBeInTheDocument());
  });
});

describe("when saving fails", () => {
  async function pickAndSave() {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    return screen.findByTestId("save-failure");
  }

  it("shows the server's words for a refused save, and keeps what was entered", async () => {
    setup({ script: { save: () => jsonReply(400, { code: "snapshot_too_large", message: "The Snapshot is over 1 MB" }) } });
    const failure = await pickAndSave();
    expect(failure).toHaveTextContent("The sentence could not be saved: The Snapshot is over 1 MB");
    expect(within(failure).queryByRole("button", { name: "Open settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "猫" })).toHaveAttribute("aria-pressed", "true");
    expect(saveButton()).toBeEnabled();
  });

  it("words a refusal by its code in Japanese for the Japanese Interface Language", async () => {
    setup({
      settings: { ...SETTINGS, settings: { ...SETTINGS.settings, interfaceLanguage: "ja" } },
      script: { save: () => jsonReply(400, { code: "too_many_targets", message: "at most 50" }) },
    });
    await userEvent.click(await screen.findByRole("button", { name: "猫" }));
    await userEvent.click(await screen.findByRole("button", { name: "保存" }));
    const failure = await screen.findByTestId("save-failure");
    expect(failure).toHaveTextContent("1つの文の対象語は50語までです");
  });

  it("words a request that was too large", async () => {
    setup({ script: { save: () => packResponse(413, "too big", "text/plain") } });
    expect(await pickAndSave()).toHaveTextContent("The sentence could not be saved: Request body too large");
  });

  it("sends the Learner to the settings when the token is not accepted", async () => {
    const fake = setup({ script: { save: () => jsonReply(401, { code: "invalid_device_token", message: "no" }) } });
    const failure = await pickAndSave();
    expect(failure).toHaveTextContent("The server did not accept the Device Token");
    await userEvent.click(within(failure).getByRole("button", { name: "Open settings" }));
    expect(called(fake, "open_settings")).toHaveLength(1);
  });

  it("says when the token cannot be used for Mining", async () => {
    const failure = await (async () => {
      setup({ script: { save: () => jsonReply(403, { code: "insufficient_scope", message: "no" }) } });
      return pickAndSave();
    })();
    expect(failure).toHaveTextContent("This token cannot be used for Mining");
    expect(within(failure).getByRole("button", { name: "Open settings" })).toBeInTheDocument();
  });

  it("says when the Scanner is not set up", async () => {
    setup({ script: { save: () => ({ reject: { kind: "noToken" } }) } });
    const failure = await pickAndSave();
    expect(failure).toHaveTextContent("Set the server address and the Device Token in the settings");
    expect(within(failure).getByRole("button", { name: "Open settings" })).toBeInTheDocument();
  });

  it("says when the server cannot be reached and that nothing was saved", async () => {
    setup({ script: { save: () => ({ reject: { kind: "network", message: "refused" } }) } });
    const failure = await pickAndSave();
    expect(failure).toHaveTextContent("Cannot reach the server, so nothing was saved");
    expect(within(failure).getByRole("button", { name: "Open settings" })).toBeInTheDocument();
  });

  it("clears the error when the Learner changes something, and saves again", async () => {
    let attempt = 0;
    const fake = setup({ script: { save: () => (attempt++ === 0 ? jsonReply(500, { code: "internal", message: "oops" }) : jsonReply(201, saved())) } });
    await pickAndSave();
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    await waitFor(() => expect(screen.queryByTestId("save-failure")).not.toBeInTheDocument());
    await userEvent.click(saveButton());
    await screen.findByTestId("saved");
    expect(saves(fake)).toHaveLength(2);
  });
});

describe("the keyboard", () => {
  it("saves with Ctrl+Enter from the text box", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(screen.getByRole("textbox", { name: /Correct any mistakes/ }));
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await screen.findByTestId("saved");
    expect(saves(fake)).toHaveLength(1);
  });

  it("does not save with Ctrl+Enter while there is no Target Word", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("textbox", { name: /Correct any mistakes/ }));
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(saves(fake)).toHaveLength(0);
  });

  it("does not add a line break to the text on Ctrl+Enter", async () => {
    setup();
    await ready();
    const box = screen.getByRole("textbox", { name: /Correct any mistakes/ });
    await userEvent.click(box);
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect((box as HTMLTextAreaElement).value).toBe("猫が好きです。");
  });

  it("closes the picker with Esc", async () => {
    const fake = setup();
    await ready();
    await userEvent.keyboard("{Escape}");
    expect(called(fake, "hide_window")).toHaveLength(1);
  });

  it("closes the picker from its Cancel button too", async () => {
    const fake = setup();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(called(fake, "hide_window")).toHaveLength(1);
  });

  it("cancels only the question with Esc when a duplicate is shown", async () => {
    const fake = setup({
      script: { save: () => jsonReply(409, { code: "duplicate_mined_sentence", message: "dup", existing: saved() }) },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("duplicate-panel");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("duplicate-panel")).not.toBeInTheDocument();
    expect(called(fake, "hide_window")).toHaveLength(0);
  });
});

describe("the seam for the Study List", () => {
  it("draws what the extension offers between the Source and the Save button, with the picked words", async () => {
    const seen: { targets: string[]; saving: boolean }[] = [];
    setup({
      extension: {
        render: ({ targets, saving }) => {
          seen.push({ targets: targets.map((t) => t.spelling), saving });
          return <label>Add to a Study List</label>;
        },
      },
    });
    await ready();
    expect(screen.getByText("Add to a Study List")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    expect(seen.at(-1)).toEqual({ targets: ["猫"], saving: false });
  });

  it("tells the extension about the saved sentence and the words sent, and survives its failure", async () => {
    const heard: unknown[] = [];
    const fake = setup({
      extension: {
        afterSave: (saved) => {
          heard.push(saved);
          throw new Error("MaruMori is down");
        },
      },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(heard).toEqual([{ sentence: saved(), merged: false, targets: [{ entSeq: 1467640, spelling: "猫" }] }]);
    expect(saves(fake)).toHaveLength(1);
  });

  it("is not told about a sentence that was not saved", async () => {
    const heard: unknown[] = [];
    setup({
      script: { save: () => jsonReply(400, { code: "invalid_text", message: "bad" }) },
      extension: { afterSave: (saved) => void heard.push(saved) },
    });
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "猫" }));
    await userEvent.click(saveButton());
    await screen.findByTestId("save-failure");
    expect(heard).toEqual([]);
  });
});

describe("the fake dictionary", () => {
  it("splits only the words it knows", () => {
    expect(tokensOf("猫が好きです。").map((token) => [token.surface, token.start, token.end])).toEqual([
      ["猫", 0, 1],
      ["好き", 2, 4],
    ]);
  });
});
