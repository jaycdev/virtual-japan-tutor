// "Add to a MaruMori Study List" in the picker (issue #154, ADR 0018): hidden without a MaruMori
// key, the Learner's lists to choose from, the choice remembered, the Target Words added after the
// Mined Sentence is saved, and what the Learner sees when they all are, some are not, or the call
// fails. The Mined Sentence is saved whatever happens to the words.

import type { MinedSentence } from "@vjt/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { BridgeProvider } from "../app/bridge.tsx";
import { SavedLanguage, SettingsViewProvider } from "../app/settingsView.tsx";
import type { CaptureInfo, SettingsView } from "../ipc/types.ts";
import { fakeBridge, jsonReply, type InvokeCall } from "../test/fakeRust.ts";
import { respond, type ServerScript, type StudyListAddBody } from "../test/fakeServer.ts";
import { audioInfo } from "../test/fixtures.ts";
import { SAVED_CLOSE_DELAY_MS } from "./CaptureEditor.tsx";
import { PickerView } from "./PickerView.tsx";

const NOUNS = { key: "StudyLists/1", title: "Nouns" };
const VERBS = { key: "StudyLists/2", title: "Verbs 《かっこ》" };
const LISTS = [NOUNS, VERBS];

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

const CAT = { entSeq: 1467640, spelling: "猫" };
const LIKE = { entSeq: 1604890, spelling: "好き" };

function saved(over: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: "ms-1",
    text: "猫が好きです。",
    source: "Some Game - Chapter 3",
    targets: [CAT],
    translation: null,
    hasSnapshot: true,
    hasVoiceClip: true,
    createdAt: "2026-12-18T10:00:00Z",
    updatedAt: "2026-12-18T10:00:00Z",
    ...over,
  };
}

const item = (target: { entSeq: number; spelling: string }, status: "added" | "not_found" | "failed", marumoriUrl: string) => ({
  ...target,
  status,
  marumoriUrl,
});

const catUrl = "https://marumori.io/dictionary/vocabulary/37438?form=%E7%8C%AB";
const likeUrl = "https://marumori.io/dictionary/search?q=%E5%A5%BD%E3%81%8D";

interface Setup {
  settings?: SettingsView;
  script?: ServerScript;
  /** `open_marumori_url` rejects. */
  openFails?: boolean;
}

function setup({ settings = SETTINGS, script = {}, openFails = false }: Setup = {}) {
  // Rust keeps the settings and tells every window when they change; so does this.
  let current = settings;
  const fake = fakeBridge((call: InvokeCall) => {
    switch (call.command) {
      case "get_settings":
        return current;
      case "remember_study_list": {
        const { enabled, listKey } = call.args as { enabled: boolean; listKey: string };
        current = { ...current, settings: { ...current.settings, marumoriStudyList: { enabled, listKey } } };
        fake.events.emit("settings-changed", current);
        return current;
      }
      case "open_marumori_url":
        if (openFails) throw "the page could not be opened";
        return undefined;
      case "get_capture_view":
        return { capture: CAPTURE, failure: null };
      case "get_capture_image":
        return new Uint8Array([1, 2, 3]);
      case "api_request":
        return respond(call, { save: () => jsonReply(201, saved()), ...script });
      case "encode_voice_clip":
        return new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
      default:
        // hide_window, open_settings, set_tray_labels, remember_source.
        return undefined;
    }
  });
  render(
    <BridgeProvider bridge={fake.bridge}>
      <SettingsViewProvider>
        <SavedLanguage>
          <PickerView />
        </SavedLanguage>
      </SettingsViewProvider>
    </BridgeProvider>,
  );
  return fake;
}

type Fake = ReturnType<typeof setup>;

const called = (fake: Fake, command: string) => fake.invoke.calls.filter((call) => call.command === command);
const apiCalls = (fake: Fake, path: string) => fake.invoke.calls.filter((call) => call.headers["x-vjt-path"] === path);
const listCalls = (fake: Fake) => apiCalls(fake, "/mining/marumori/study-lists");
const addCalls = (fake: Fake) => apiCalls(fake, "/mining/marumori/study-list-items");
const posted = (call: InvokeCall) => JSON.parse(new TextDecoder().decode(call.args as Uint8Array)) as StudyListAddBody;
const remembered = (fake: Fake) =>
  called(fake, "remember_study_list").map((call) => call.args as { enabled: boolean; listKey: string });

const withLists = (lists = LISTS) => ({ studyLists: jsonReply(200, lists) });
const remembering = (enabled: boolean, listKey: string): SettingsView => ({
  ...SETTINGS,
  settings: { ...SETTINGS.settings, marumoriStudyList: { enabled, listKey } },
});

async function ready() {
  await screen.findByRole("button", { name: "猫" });
}
const checkbox = () => screen.findByRole("checkbox", { name: "Add to a MaruMori Study List" });
const chooser = () => screen.getByRole("combobox", { name: "Study List" });
const saveButton = () => screen.getByRole("button", { name: "Save" });

async function pickAndSave(...words: string[]) {
  for (const word of words) await userEvent.click(screen.getByRole("button", { name: word }));
  await userEvent.click(saveButton());
}

describe("when MaruMori is not connected", () => {
  it("shows neither the checkbox nor the chooser, and saving goes on as usual", async () => {
    const fake = setup();
    await ready();
    await waitFor(() => expect(listCalls(fake)).toHaveLength(1));
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Study List" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load your MaruMori Study Lists/)).not.toBeInTheDocument();

    await pickAndSave("猫");
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(addCalls(fake)).toHaveLength(0);
  });
});

describe("the lists", () => {
  it("are fetched when the picker opens and offered under the Target Words, unticked", async () => {
    const fake = setup({ script: withLists() });
    expect(await checkbox()).not.toBeChecked();
    expect(listCalls(fake)).toHaveLength(1);
    expect(listCalls(fake)[0]!.headers["x-vjt-method"]).toBe("GET");
    expect(within(chooser()).getAllByRole("option").map((option) => option.textContent)).toEqual(["Choose a list", "Nouns", "Verbs 《かっこ》"]);
    // Nothing to choose until the box is ticked.
    expect(chooser()).toBeDisabled();
    // Below the Target Words, before the Source.
    const words = screen.getByRole("heading", { name: "Target Words" });
    const source = screen.getByRole("combobox", { name: /^Source/ });
    const box = await checkbox();
    expect(words.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(box.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("start on the first list when the box is ticked with none chosen, and remember it", async () => {
    const fake = setup({ script: withLists() });
    await userEvent.click(await checkbox());
    expect(await checkbox()).toBeChecked();
    expect(chooser()).toBeEnabled();
    expect(chooser()).toHaveValue(NOUNS.key);
    expect(remembered(fake)).toEqual([{ enabled: true, listKey: NOUNS.key }]);
  });

  it("remember the list the Learner picks, and a box ticked off with its list", async () => {
    const fake = setup({ script: withLists() });
    await userEvent.click(await checkbox());
    await userEvent.selectOptions(chooser(), VERBS.key);
    expect(chooser()).toHaveValue(VERBS.key);
    await userEvent.click(await checkbox());
    expect(await checkbox()).not.toBeChecked();
    expect(chooser()).toHaveValue(VERBS.key);
    expect(chooser()).toBeDisabled();
    expect(remembered(fake)).toEqual([
      { enabled: true, listKey: NOUNS.key },
      { enabled: true, listKey: VERBS.key },
      { enabled: false, listKey: VERBS.key },
    ]);
  });

  it("show the Learner's own titles as typed, with no furigana read into them", async () => {
    setup({
      settings: { ...SETTINGS, settings: { ...SETTINGS.settings, interfaceLanguage: "ja-furigana" } },
      script: withLists([{ key: "StudyLists/3", title: "漢字《かんじ》" }]),
    });
    await screen.findByRole("option", { name: "漢字《かんじ》" });
    expect(document.querySelectorAll("option rt")).toHaveLength(0);
  });

  it("say so when the Learner has none, and can be refreshed", async () => {
    const fake = setup({ script: withLists([]) });
    expect(await screen.findByText("You have no Study Lists on MaruMori to add to.")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh the lists" }));
    await waitFor(() => expect(listCalls(fake)).toHaveLength(2));
  });

  it("are fetched again by the refresh button", async () => {
    const fake = setup({ script: withLists() });
    await userEvent.click(await screen.findByRole("button", { name: "Refresh the lists" }));
    await waitFor(() => expect(listCalls(fake)).toHaveLength(2));
    expect(await checkbox()).toBeInTheDocument();
  });

  it("are kept for the Scanner's session: the next capture does not ask again", async () => {
    const fake = setup({ script: withLists() });
    await checkbox();
    fake.events.emit("capture-ready", { ...CAPTURE, id: 2 });
    await waitFor(() => expect(called(fake, "get_capture_image").some((call) => (call.args as { id: number }).id === 2)).toBe(true));
    await ready();
    expect(await checkbox()).toBeInTheDocument();
    expect(listCalls(fake)).toHaveLength(1);
  });
});

describe("when MaruMori cannot be asked", () => {
  const failing = { studyLists: jsonReply(502, { code: "marumori_unavailable", message: "MaruMori is down" }) };

  it("shows one quiet line and a retry, and saving is still possible", async () => {
    const fake = setup({ script: failing });
    expect(await screen.findByText("Couldn't load your MaruMori Study Lists")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();

    await ready();
    await pickAndSave("猫");
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(addCalls(fake)).toHaveLength(0);
    await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1), { timeout: 4000 });
  });

  it("offers the lists once a retry gets them", async () => {
    let answer: ServerScript["studyLists"] = failing.studyLists;
    const fake = setup({ script: { get studyLists() { return answer; } } });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listCalls(fake)).toHaveLength(2));
    expect(screen.getByText("Couldn't load your MaruMori Study Lists")).toBeInTheDocument();

    answer = jsonReply(200, LISTS);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await checkbox()).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your MaruMori Study Lists")).not.toBeInTheDocument();
  });

  it("is a failure of the transport too", async () => {
    setup({ script: { studyLists: { reject: { kind: "network", message: "refused" } } } });
    expect(await screen.findByText("Couldn't load your MaruMori Study Lists")).toBeInTheDocument();
  });
});

describe("what the picker starts with", () => {
  it("is the choice the Scanner remembered", async () => {
    setup({ settings: remembering(true, VERBS.key), script: withLists() });
    expect(await checkbox()).toBeChecked();
    expect(chooser()).toHaveValue(VERBS.key);
    expect(chooser()).toBeEnabled();
  });

  it("is unticked with the remembered list ready when that is how it was left", async () => {
    setup({ settings: remembering(false, VERBS.key), script: withLists() });
    expect(await checkbox()).not.toBeChecked();
    expect(chooser()).toHaveValue(VERBS.key);
  });

  it("is unticked with no list when the remembered list is gone, and says nothing about it", async () => {
    const fake = setup({ settings: remembering(true, "StudyLists/gone"), script: withLists() });
    expect(await checkbox()).not.toBeChecked();
    expect(chooser()).toHaveValue("");
    expect(chooser()).toBeDisabled();
    await ready();
    await pickAndSave("猫");
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(addCalls(fake)).toHaveLength(0);
  });

  it("is the first list when the box is ticked after the remembered list is gone", async () => {
    setup({ settings: remembering(true, "StudyLists/gone"), script: withLists() });
    await userEvent.click(await checkbox());
    expect(chooser()).toHaveValue(NOUNS.key);
  });

  it("carries over to the next capture", async () => {
    const fake = setup({ script: withLists() });
    await userEvent.click(await checkbox());
    await userEvent.selectOptions(chooser(), VERBS.key);
    fake.events.emit("capture-ready", { ...CAPTURE, id: 2 });
    await waitFor(() => expect(called(fake, "get_capture_image").some((call) => (call.args as { id: number }).id === 2)).toBe(true));
    await ready();
    expect(await checkbox()).toBeChecked();
    expect(chooser()).toHaveValue(VERBS.key);
  });
});

describe("adding the Target Words once the sentence is saved", () => {
  const addAll = (body: StudyListAddBody) =>
    jsonReply(200, { results: body.targets.map((target) => item(target, "added", catUrl)) });

  it("sends the saved sentence's words and the chosen list, after the sentence is saved", async () => {
    const fake = setup({
      settings: remembering(true, VERBS.key),
      script: { ...withLists(), studyListAdd: addAll },
    });
    await checkbox();
    await ready();
    await pickAndSave("猫", "好き");
    expect(await screen.findByTestId("study-list-added")).toBeInTheDocument();

    const order = fake.invoke.calls.map((call) => call.headers["x-vjt-path"]).filter((path) => path === "/mining/sentences" || path === "/mining/marumori/study-list-items");
    expect(order).toEqual(["/mining/sentences", "/mining/marumori/study-list-items"]);
    expect(addCalls(fake)).toHaveLength(1);
    expect(addCalls(fake)[0]!.headers["x-vjt-method"]).toBe("POST");
    expect(posted(addCalls(fake)[0]!)).toEqual({ listKey: VERBS.key, targets: [CAT, LIKE] });
  });

  it("is told of a ticked box only: nothing is sent when it is not ticked", async () => {
    const fake = setup({ script: { ...withLists(), studyListAdd: addAll } });
    await checkbox();
    await ready();
    await pickAndSave("猫");
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(addCalls(fake)).toHaveLength(0);
    expect(screen.queryByTestId("study-list-result")).not.toBeInTheDocument();
    await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1), { timeout: 4000 });
  });

  it("sends nothing when the sentence was not saved", async () => {
    const fake = setup({
      settings: remembering(true, NOUNS.key),
      script: { ...withLists(), studyListAdd: addAll, save: () => jsonReply(400, { code: "invalid_text", message: "bad" }) },
    });
    await checkbox();
    await ready();
    await pickAndSave("猫");
    await screen.findByTestId("save-failure");
    expect(addCalls(fake)).toHaveLength(0);
  });

  it("also adds the words of a save that was merged into a sentence the Learner had", async () => {
    const fake = setup({
      settings: remembering(true, NOUNS.key),
      script: {
        ...withLists(),
        studyListAdd: addAll,
        save: (form) =>
          form.get("merge") === "true"
            ? jsonReply(200, saved({ targets: [CAT, LIKE] }))
            : jsonReply(409, { code: "duplicate_mined_sentence", message: "dup", existing: saved() }),
      },
    });
    await checkbox();
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "好き" }));
    await userEvent.click(saveButton());
    await userEvent.click(await screen.findByRole("button", { name: "Merge" }));
    expect(await screen.findByTestId("study-list-added")).toBeInTheDocument();
    expect(addCalls(fake)).toHaveLength(1);
    expect(posted(addCalls(fake)[0]!)).toEqual({ listKey: NOUNS.key, targets: [LIKE] });
  });

  describe("when every word is added", () => {
    it("says how many went where, shows the title as typed, and the picker puts itself away as usual", async () => {
      const fake = setup({
        settings: remembering(true, VERBS.key),
        script: { ...withLists(), studyListAdd: addAll },
      });
      await checkbox();
      await ready();
      await pickAndSave("猫", "好き");
      const line = await screen.findByTestId("study-list-added");
      expect(line).toHaveTextContent("Added 2 words to Verbs 《かっこ》");
      expect(screen.queryByTestId("study-list-problems")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Open .* on MaruMori/ })).not.toBeInTheDocument();
      expect(called(fake, "hide_window")).toHaveLength(0);
      await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1), { timeout: SAVED_CLOSE_DELAY_MS + 2500 });
    });

    it("says 'word' for one", async () => {
      setup({ settings: remembering(true, NOUNS.key), script: { ...withLists(), studyListAdd: addAll } });
      await checkbox();
      await ready();
      await pickAndSave("猫");
      expect(await screen.findByTestId("study-list-added")).toHaveTextContent("Added 1 word to Nouns");
    });

    it("does not read a title as furigana", async () => {
      setup({
        settings: {
          ...SETTINGS,
          settings: { ...SETTINGS.settings, interfaceLanguage: "ja-furigana", marumoriStudyList: { enabled: true, listKey: "StudyLists/3" } },
        },
        script: { studyLists: jsonReply(200, [{ key: "StudyLists/3", title: "漢字《かんじ》" }]), studyListAdd: addAll },
      });
      await screen.findByRole("option", { name: "漢字《かんじ》" });
      await ready();
      await userEvent.click(screen.getByRole("button", { name: "猫" }));
      await userEvent.click(screen.getByRole("button", { name: "保存" }));
      const line = await screen.findByTestId("study-list-added");
      expect(line).toHaveTextContent("漢字《かんじ》");
      expect([...line.querySelectorAll("rt")].map((rt) => rt.textContent)).not.toContain("かんじ");
    });

    it("waits for the answer before putting the picker away, even when it is slow", async () => {
      let answer: (reply: Uint8Array) => void = () => undefined;
      const slow = new Promise<Uint8Array>((resolve) => (answer = resolve));
      const fake = setup({
        settings: remembering(true, NOUNS.key),
        script: {
          ...withLists(),
          studyListAdd: () => slow,
        },
      });
      await checkbox();
      await ready();
      await pickAndSave("猫");
      expect(await screen.findByTestId("study-list-adding")).toHaveTextContent("Adding the words to Nouns");
      await new Promise((resolve) => setTimeout(resolve, SAVED_CLOSE_DELAY_MS + 300));
      expect(called(fake, "hide_window")).toHaveLength(0);
      answer(jsonReply(200, { results: [item(CAT, "added", catUrl)] }));
      expect(await screen.findByTestId("study-list-added")).toBeInTheDocument();
      await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1), { timeout: SAVED_CLOSE_DELAY_MS + 2500 });
    });
  });

  describe("when a word is not added", () => {
    const partial = (body: StudyListAddBody) =>
      jsonReply(200, {
        results: body.targets.map((target) =>
          target.spelling === "猫" ? item(target, "added", catUrl) : item(target, "not_found", likeUrl),
        ),
      });

    async function saveWithTwoWords(script: ServerScript, options: Pick<Setup, "openFails"> = {}) {
      const fake = setup({ settings: remembering(true, NOUNS.key), script: { ...withLists(), ...script }, ...options });
      await checkbox();
      await ready();
      await pickAndSave("猫", "好き");
      return fake;
    }

    it("shows each such word with an Open on MaruMori button and a Close button, and does not put the picker away", async () => {
      const fake = await saveWithTwoWords({ studyListAdd: partial });
      const problems = await screen.findByTestId("study-list-problems");
      expect(screen.getByTestId("study-list-added")).toHaveTextContent("Added 1 word to Nouns");
      expect(within(problems).getAllByRole("listitem")).toHaveLength(1);
      expect(within(problems).getByText("好き")).toBeInTheDocument();
      expect(within(problems).getByRole("button", { name: "Open 好き on MaruMori" })).toHaveTextContent("Open on MaruMori");
      expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
      // Still there well after the usual moment.
      await new Promise((resolve) => setTimeout(resolve, SAVED_CLOSE_DELAY_MS + 500));
      expect(called(fake, "hide_window")).toHaveLength(0);
      expect(screen.getByTestId("study-list-problems")).toBeInTheDocument();
    });

    it("opens the word's address in the browser through Rust, and Close puts the picker away", async () => {
      const fake = await saveWithTwoWords({ studyListAdd: partial });
      await userEvent.click(await screen.findByRole("button", { name: "Open 好き on MaruMori" }));
      expect(called(fake, "open_marumori_url").map((call) => call.args)).toEqual([{ url: likeUrl }]);
      expect(screen.queryByText("The page could not be opened.")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(called(fake, "hide_window")).toHaveLength(1);
    });

    it("lists a word that failed too, each with its own address", async () => {
      const fake = await saveWithTwoWords({
        studyListAdd: (body) =>
          jsonReply(200, { results: [item(body.targets[0]!, "failed", catUrl), item(body.targets[1]!, "not_found", likeUrl)] }),
      });
      const problems = await screen.findByTestId("study-list-problems");
      expect(within(problems).getAllByRole("listitem").map((li) => li.textContent?.replace("Open on MaruMori", ""))).toEqual(["猫", "好き"]);
      expect(screen.queryByTestId("study-list-added")).not.toBeInTheDocument();
      await userEvent.click(within(problems).getByRole("button", { name: "Open 猫 on MaruMori" }));
      await userEvent.click(within(problems).getByRole("button", { name: "Open 好き on MaruMori" }));
      expect(called(fake, "open_marumori_url").map((call) => (call.args as { url: string }).url)).toEqual([catUrl, likeUrl]);
    });

    it("says so quietly when the browser could not be started", async () => {
      await saveWithTwoWords({ studyListAdd: partial }, { openFails: true });
      await userEvent.click(await screen.findByRole("button", { name: "Open 好き on MaruMori" }));
      expect(await screen.findByText("The page could not be opened.")).toBeInTheDocument();
    });
  });

  describe("when the call itself fails", () => {
    it("keeps the sentence saved and shows every word with a link to its search page, until closed", async () => {
      const fake = setup({
        settings: remembering(true, NOUNS.key),
        script: { ...withLists(), studyListAdd: () => jsonReply(500, { code: "internal", message: "boom" }) },
      });
      await checkbox();
      await ready();
      await pickAndSave("猫", "好き");
      const problems = await screen.findByTestId("study-list-problems");
      expect(screen.getByTestId("saved")).toBeInTheDocument();
      expect(problems).toHaveTextContent("The words could not be added to Nouns.");
      expect(within(problems).getAllByRole("listitem")).toHaveLength(2);
      await userEvent.click(within(problems).getByRole("button", { name: "Open 猫 on MaruMori" }));
      await userEvent.click(within(problems).getByRole("button", { name: "Open 好き on MaruMori" }));
      expect(called(fake, "open_marumori_url").map((call) => (call.args as { url: string }).url)).toEqual([
        "https://marumori.io/dictionary/search?q=%E7%8C%AB",
        likeUrl,
      ]);
      await new Promise((resolve) => setTimeout(resolve, SAVED_CLOSE_DELAY_MS + 500));
      expect(called(fake, "hide_window")).toHaveLength(0);
    });

    it("is the same when the server cannot be reached", async () => {
      setup({
        settings: remembering(true, NOUNS.key),
        script: { ...withLists(), studyListAdd: () => ({ reject: { kind: "network", message: "refused" } }) },
      });
      await checkbox();
      await ready();
      await pickAndSave("猫");
      const problems = await screen.findByTestId("study-list-problems");
      expect(within(problems).getAllByRole("listitem")).toHaveLength(1);
      expect(screen.getByTestId("saved")).toBeInTheDocument();
    });

    it("is the same when MaruMori was disconnected meanwhile", async () => {
      setup({
        settings: remembering(true, NOUNS.key),
        script: {
          ...withLists(),
          studyListAdd: () => jsonReply(409, { code: "marumori_not_connected", message: "not connected" }),
        },
      });
      await checkbox();
      await ready();
      await pickAndSave("猫");
      expect(await screen.findByTestId("study-list-problems")).toBeInTheDocument();
    });
  });
});

describe("when the key is the problem", () => {
  it("says a key that cannot be read must be entered again, instead of hiding the option", async () => {
    setup({ script: { studyLists: jsonReply(409, { code: "marumori_key_unreadable", message: "cannot decrypt" }) } });
    expect(await screen.findByText("Your MaruMori key can't be read — enter it again in Settings")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your MaruMori Study Lists")).not.toBeInTheDocument();
  });

  it("says a key MaruMori refused must be checked, on the list route", async () => {
    const fake = setup({ script: { studyLists: jsonReply(502, { code: "marumori_auth", message: "rejected" }) } });
    expect(await screen.findByText("MaruMori refused your key — check it in Settings")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open settings" }));
    expect(called(fake, "open_settings")).toHaveLength(1);
  });

  it("still hides the option for a Learner who has not connected MaruMori", async () => {
    setup({ script: { studyLists: jsonReply(409, { code: "marumori_not_connected", message: "x" }) } });
    await ready();
    expect(screen.queryByTestId("study-list-failed")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Study List/ })).not.toBeInTheDocument();
  });

  it("offers the lists once the key is fixed and the Learner tries again", async () => {
    let answer: ServerScript["studyLists"] = jsonReply(409, { code: "marumori_key_unreadable", message: "x" });
    setup({
      script: {
        get studyLists() {
          return answer;
        },
      },
    });
    await screen.findByText("Your MaruMori key can't be read — enter it again in Settings");
    answer = jsonReply(200, LISTS);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await checkbox()).toBeInTheDocument();
  });

  async function saveWith(studyListAdd: ServerScript["studyListAdd"]) {
    const fake = setup({ settings: remembering(true, NOUNS.key), script: { ...withLists(), studyListAdd } });
    await checkbox();
    await ready();
    await pickAndSave("猫", "好き");
    return fake;
  }

  it("says so on the add route when MaruMori refuses the key, with every word to open", async () => {
    await saveWith(() => jsonReply(502, { code: "marumori_auth", message: "rejected" }));
    const problems = await screen.findByTestId("study-list-problems");
    expect(problems).toHaveTextContent("MaruMori refused your key — check it in Settings.");
    expect(within(problems).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByTestId("saved")).toBeInTheDocument();
  });

  it("says so on the add route when the key cannot be read", async () => {
    await saveWith(() => jsonReply(409, { code: "marumori_key_unreadable", message: "x" }));
    const problems = await screen.findByTestId("study-list-problems");
    expect(problems).toHaveTextContent("Your MaruMori key can't be read — enter it again in Settings.");
    expect(within(problems).getAllByRole("listitem")).toHaveLength(2);
  });
});

describe("words whose outcome is unknown", () => {
  it("say they may already have been added and to check on MaruMori, apart from a plain failure", async () => {
    const fake = setup({
      settings: remembering(true, NOUNS.key),
      script: {
        ...withLists(),
        studyListAdd: () =>
          jsonReply(200, {
            results: [
              { ...CAT, status: "failed", marumoriUrl: catUrl, maybeAdded: true },
              { ...LIKE, status: "failed", marumoriUrl: likeUrl },
            ],
          }),
      },
    });
    await checkbox();
    await ready();
    await pickAndSave("猫", "好き");
    const problems = await screen.findByTestId("study-list-problems");
    const [maybe, plain] = within(problems).getAllByRole("listitem");
    expect(maybe).toHaveTextContent("may already have been added — check on MaruMori");
    expect(within(maybe!).getByRole("button", { name: "Open 猫 on MaruMori" })).toBeInTheDocument();
    expect(plain).not.toHaveTextContent("may already have been added");
    await userEvent.click(within(maybe!).getByRole("button", { name: "Open 猫 on MaruMori" }));
    expect(called(fake, "open_marumori_url").map((call) => call.args)).toEqual([{ url: catUrl }]);
  });
});

describe("a list that is not the Learner's any more", () => {
  const invalid = () => jsonReply(400, { code: "invalid_list_key", message: "not one of your lists" });

  function gone(lists: () => typeof LISTS): ServerScript {
    return {
      get studyLists() {
        return jsonReply(200, lists());
      },
      studyListAdd: invalid,
    };
  }

  it("fails the add for every word with links, asks for the lists again and forgets the list that is gone", async () => {
    let current = LISTS;
    const fake = setup({ settings: remembering(true, NOUNS.key), script: gone(() => current) });
    await checkbox();
    await ready();
    current = [VERBS];
    await pickAndSave("猫", "好き");
    const problems = await screen.findByTestId("study-list-problems");
    expect(problems).toHaveTextContent("The words could not be added to Nouns.");
    expect(within(problems).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByTestId("saved")).toBeInTheDocument();
    await waitFor(() => expect(listCalls(fake)).toHaveLength(2));
    await waitFor(() => expect(remembered(fake).at(-1)).toEqual({ enabled: false, listKey: "" }));
  });

  it("keeps the remembered list when the lists are asked for again and it is still there", async () => {
    const fake = setup({ settings: remembering(true, NOUNS.key), script: gone(() => LISTS) });
    await checkbox();
    await ready();
    await pickAndSave("猫");
    await screen.findByTestId("study-list-problems");
    await waitFor(() => expect(listCalls(fake)).toHaveLength(2));
    expect(remembered(fake)).toEqual([]);
  });
});

describe("a new capture while words are still being added", () => {
  const catAdded = (body: StudyListAddBody) =>
    jsonReply(200, { results: body.targets.map((target) => item(target, "added", catUrl)) });

  async function captureWhileAdding(answerTo: (resolve: (reply: Uint8Array) => void) => void) {
    let answer: (reply: Uint8Array) => void = () => undefined;
    let calls = 0;
    const fake = setup({
      settings: remembering(true, NOUNS.key),
      script: {
        ...withLists(),
        studyListAdd: (body) => {
          calls += 1;
          // Only the first sentence's call is slow.
          return calls === 1 ? new Promise<Uint8Array>((resolve) => (answer = resolve)) : catAdded(body);
        },
      },
    });
    await checkbox();
    await ready();
    await pickAndSave("猫");
    await screen.findByTestId("study-list-adding");
    fake.events.emit("capture-ready", { ...CAPTURE, id: 2 });
    await waitFor(() => expect(called(fake, "get_capture_image").some((call) => (call.args as { id: number }).id === 2)).toBe(true));
    await ready();
    expect(screen.queryByTestId("saved")).not.toBeInTheDocument();
    expect(await screen.findByTestId("study-list-earlier-adding")).toHaveTextContent(
      "Still adding the previous sentence's words to Nouns",
    );
    answerTo((reply) => answer(reply));
    return fake;
  }

  it("leaves no notice behind when the words are added", async () => {
    await captureWhileAdding((resolve) => resolve(catAdded({ listKey: NOUNS.key, targets: [CAT] })));
    await waitFor(() => expect(screen.queryByTestId("study-list-earlier")).not.toBeInTheDocument());
  });

  it("shows the words that were not added, with their links, above the new capture until dismissed", async () => {
    const fake = await captureWhileAdding((resolve) => resolve(jsonReply(200, { results: [item(CAT, "not_found", likeUrl)] })));
    const notice = await screen.findByTestId("study-list-earlier-problems");
    expect(notice).toHaveTextContent("Previous sentence: 猫が好きです。");
    expect(within(notice).getAllByRole("listitem")).toHaveLength(1);
    // Above the new capture's own title.
    expect(
      notice.compareDocumentPosition(screen.getByRole("heading", { name: "Captured sentence" })) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.click(within(notice).getByRole("button", { name: "Open 猫 on MaruMori" }));
    expect(called(fake, "open_marumori_url").map((call) => call.args)).toEqual([{ url: likeUrl }]);
    await userEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("study-list-earlier")).not.toBeInTheDocument();
  });

  it("keeps the picker open after the new sentence is saved while the notice has not been dismissed", async () => {
    const fake = await captureWhileAdding((resolve) => resolve(jsonReply(200, { results: [item(CAT, "failed", catUrl)] })));
    const notice = await screen.findByTestId("study-list-earlier-problems");
    await pickAndSave("猫");
    expect(await screen.findByTestId("saved")).toBeInTheDocument();
    expect(screen.getByTestId("study-list-earlier-problems")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, SAVED_CLOSE_DELAY_MS + 500));
    expect(called(fake, "hide_window")).toHaveLength(0);
    await userEvent.click(within(screen.getByTestId("study-list-earlier-problems")).getByRole("button", { name: "Dismiss" }));
    expect(notice).not.toBeInTheDocument();
    await waitFor(() => expect(called(fake, "hide_window")).toHaveLength(1), { timeout: SAVED_CLOSE_DELAY_MS + 2500 });
  });
});
