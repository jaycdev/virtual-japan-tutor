import { afterEach, describe, expect, it, vi } from "vitest";
import { createPanel, PANEL_ID, type Panel } from "./panel.ts";
import type { InterfaceLanguage } from "@vjt/core";
import { bytes, fakeApi, fakeAudioFactory, fakeBlobUrls, type FakeApi } from "./test/fakeApi.ts";
import { minedSentence } from "./test/sentences.ts";
import type { Preload } from "./preload.ts";

const ORIGIN = "https://vjt.example.com";
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const newest = minedSentence({ id: "s3", text: "三番目の食べる文。", source: "Show C", translation: "Third.", hasSnapshot: true, hasVoiceClip: true });
const middle = minedSentence({ id: "s2", text: "二番目の食べる文。", source: "", translation: "Second." });
const oldest = minedSentence({ id: "s1", text: "一番目の食べる文。", source: "Game A", translation: null });

const made: Panel[] = [];
afterEach(() => {
  made.splice(0).forEach((panel) => panel.destroy());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function setup(
  api: FakeApi | null = fakeApi({ sentences: { status: "ok", sentences: [newest, middle, oldest], total: 3 } }),
  options: { language?: InterfaceLanguage; failToPlay?: boolean } = {},
) {
  const blobUrls = fakeBlobUrls();
  const audio = fakeAudioFactory({ failToPlay: options.failToPlay ?? false });
  const onSetToken = vi.fn();
  const panel = createPanel({
    doc: document,
    api,
    serverOrigin: ORIGIN,
    language: options.language ?? "en",
    onSetToken,
    createAudio: audio.create,
    blobUrls,
    shadowMode: "open",
    isUserEvent: () => true,
  });
  made.push(panel);
  document.body.append(panel.host);
  const root = panel.host.shadowRoot as ShadowRoot;
  return {
    panel,
    api,
    blobUrls,
    audio,
    onSetToken,
    root,
    text: () => root.querySelector(".panel")?.textContent ?? "",
    q: <T extends Element = HTMLElement>(selector: string) => root.querySelector<T>(selector),
    byLabel: (label: string) => root.querySelector<HTMLElement>(`[aria-label="${label}"]`),
    buttonNamed: (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name),
  };
}

describe("the Mined Sentences", () => {
  it("shows the newest first, one at a time, and pages with the arrows", async () => {
    const t = setup();
    await t.panel.showWord(1358280);
    await flush();

    expect(t.api?.listMinedSentences).toHaveBeenCalledWith(1358280);
    expect(t.q(".sentence")?.textContent).toBe("三番目の食べる文。");
    expect(t.q(".pager")?.textContent).toContain("1 of 3");
    expect(t.byLabel("Previous sentence")).toHaveProperty("disabled", true);

    t.byLabel("Next sentence")?.click();
    expect(t.q(".sentence")?.textContent).toBe("二番目の食べる文。");
    expect(t.q(".pager")?.textContent).toContain("2 of 3");

    t.byLabel("Next sentence")?.click();
    expect(t.q(".sentence")?.textContent).toBe("一番目の食べる文。");
    expect(t.byLabel("Next sentence")).toHaveProperty("disabled", true);

    t.byLabel("Previous sentence")?.click();
    expect(t.q(".pager")?.textContent).toContain("2 of 3");
  });

  it("has no pager for a single sentence", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".pager")).toBeNull();
  });

  it("highlights the Target Word as it stands in the sentence", async () => {
    const t = setup();
    await t.panel.showWord(1358280);
    await flush();
    expect([...t.root.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["食べる"]);
    expect(t.q(".sentence")?.textContent).toBe("三番目の食べる文。");
  });

  it("shows the Source, and leaves it out when there is none", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".source")?.textContent).toBe("Source: Show C");
    t.byLabel("Next sentence")?.click();
    expect(t.text()).not.toContain("Source:");
  });

  it("keeps the translation blurred until it is clicked, and blurs it again on another click", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    const reveal = () => t.q(".translation");
    expect(reveal()?.classList.contains("blurred")).toBe(true);
    expect(reveal()?.textContent).toBe("Third.");

    reveal()?.click();
    expect(reveal()?.classList.contains("blurred")).toBe(false);
    reveal()?.click();
    expect(reveal()?.classList.contains("blurred")).toBe(true);
  });

  it("blurs the next sentence's translation again, and says so when there is none yet", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.q(".translation")?.click();
    t.byLabel("Next sentence")?.click();
    expect(t.q(".translation")?.classList.contains("blurred")).toBe(true);
    t.byLabel("Next sentence")?.click();
    expect(t.q(".translation")).toBeNull();
    expect(t.text()).toContain("No translation yet");
  });

  it("opens the Mining Library for the word in a new tab", async () => {
    const t = setup();
    await t.panel.showWord(1358280);
    await flush();
    const link = t.q<HTMLAnchorElement>("a.pill");
    expect(link?.textContent).toBe("Edit in Mining Library");
    expect(link?.href).toBe(`${ORIGIN}/mining?word=1358280`);
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toContain("noopener");
  });

  it("says so in one quiet line when the word has none", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [], total: 0 } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.text()).toBe("No mined sentences");
    expect(t.q("h3")).toBeNull();
    expect(t.root.querySelectorAll("button")).toHaveLength(0);
  });

  it("shows a gentle skeleton while it waits, named for assistive technology, and does not ask again for the same word", async () => {
    const t = setup();
    const loading = t.panel.showWord(1);
    expect(t.text()).toBe("");
    expect(t.q(".card.loading")?.getAttribute("role")).toBe("status");
    expect(t.q(".card.loading")?.getAttribute("aria-label")).toBe("Loading Mined Sentences…");
    expect(t.root.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    await loading;
    expect(t.q(".card.loading")).toBeNull();
    await t.panel.showWord(1);
    expect(t.api?.listMinedSentences).toHaveBeenCalledTimes(1);
    await t.panel.showWord(1, true);
    expect(t.api?.listMinedSentences).toHaveBeenCalledTimes(2);
  });

  it("drops the answer for a word the Learner has already left", async () => {
    let release: () => void = () => undefined;
    const api = fakeApi();
    api.listMinedSentences
      .mockImplementationOnce(
        () => new Promise((resolve) => (release = () => resolve({ status: "ok", sentences: [oldest], total: 1 }))),
      )
      .mockImplementationOnce(async () => ({ status: "ok", sentences: [middle], total: 1 }));
    const t = setup(api);
    void t.panel.showWord(1);
    await t.panel.showWord(2);
    release();
    await flush();
    expect(t.q(".sentence")?.textContent).toBe("二番目の食べる文。");
  });
});

describe("the Snapshot", () => {
  it("is fetched for the sentence on show only, drawn as a thumbnail through a blob URL", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.api?.snapshot).toHaveBeenCalledTimes(1);
    expect(t.api?.snapshot).toHaveBeenCalledWith("s3");
    expect(t.q<HTMLImageElement>(".thumb img")?.src).toBe(t.blobUrls.made[0]);
    expect(t.blobUrls.made).toHaveLength(1);

    t.byLabel("Next sentence")?.click();
    await flush();
    expect(t.api?.snapshot).toHaveBeenCalledTimes(1);
    expect(t.q(".thumb")).toBeNull();
  });

  it("opens larger inside the panel when clicked, and closes again", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const t = setup();
    await t.panel.showWord(1);
    await flush();

    t.q(".thumb")?.click();
    const dialog = t.q(".lightbox");
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.querySelector("img")?.getAttribute("src")).toBe(t.blobUrls.made[0]);

    t.byLabel("Close the Snapshot")?.click();
    expect(t.q(".lightbox")).toBeNull();

    t.q(".thumb")?.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(t.q(".lightbox")).toBeNull();

    t.q(".thumb")?.click();
    t.q<HTMLElement>(".lightbox")?.click();
    expect(t.q(".lightbox")).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("does not close when the picture itself is clicked", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.q(".thumb")?.click();
    t.q<HTMLElement>(".lightbox img")?.click();
    expect(t.q(".lightbox")).not.toBeNull();
  });

  it("is given back when the sentence changes, when the word is cleared, and when the panel goes", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [newest, { ...newest, id: "s4" }], total: 2 } }));
    await t.panel.showWord(1);
    await flush();
    const [first] = t.blobUrls.made;
    t.byLabel("Next sentence")?.click();
    expect(t.blobUrls.revoked).toEqual([first]);
    await flush();
    const second = t.blobUrls.made[1];
    expect(t.blobUrls.live).toEqual(new Set([second]));

    t.panel.clear();
    expect(t.blobUrls.live.size).toBe(0);

    await t.panel.showWord(2);
    await flush();
    expect(t.blobUrls.live.size).toBe(1);
    t.panel.destroy();
    expect(t.blobUrls.live.size).toBe(0);
  });

  it("is not drawn, and not leaked, when the Learner has left before it arrives", async () => {
    let arrive: () => void = () => undefined;
    const api = fakeApi({ sentences: { status: "ok", sentences: [newest, middle], total: 2 } });
    api.snapshot.mockImplementationOnce(() => new Promise((resolve) => (arrive = () => resolve(bytes(1)))));
    const t = setup(api);
    await t.panel.showWord(1);
    t.byLabel("Next sentence")?.click();
    arrive();
    await flush();
    expect(t.blobUrls.made).toHaveLength(0);
  });

  it("says so, quietly, when it cannot be loaded", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 }, snapshot: { status: "failed" } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.text()).toContain("The Snapshot could not be loaded");
    expect(t.q(".thumb")).toBeNull();
  });
});

describe("the Voice Clip", () => {
  it("is fetched when played, from its own route, and heard through a blob URL as Ogg", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.api?.voiceClip).not.toHaveBeenCalled();

    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    expect(t.api?.voiceClip).toHaveBeenCalledWith("s3");
    expect(t.q(".play")?.getAttribute("data-state")).toBe("playing");
    expect(t.q(".play svg")?.dataset.icon).toBe("stop");
    expect(t.audio.made).toHaveLength(1);
    expect(t.audio.made[0]?.url).toBe(t.blobUrls.made.at(-1));
    expect(t.audio.made[0]?.playing).toBe(true);
    expect(t.byLabel("Stop the Voice Clip")).not.toBeNull();
  });

  it("shows a triangle to play, and a spinner while the clip is on its way", async () => {
    let release: () => void = () => undefined;
    const api = fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 } });
    api.voiceClip.mockImplementation(() => new Promise((resolve) => (release = () => resolve(bytes(2)))));
    const t = setup(api);
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".play")?.getAttribute("data-state")).toBe("idle");
    expect(t.q(".play svg")?.dataset.icon).toBe("play");

    t.byLabel("Play the Voice Clip")?.click();
    expect(t.q(".play")?.getAttribute("data-state")).toBe("loading");
    expect(t.q(".play svg")?.dataset.icon).toBe("spinner");
    expect(t.byLabel("Stop the Voice Clip")).not.toBeNull();
    release();
    await flush();
    expect(t.q(".play svg")?.dataset.icon).toBe("stop");
  });

  it("stops when pressed again, and plays again without fetching again", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    t.byLabel("Stop the Voice Clip")?.click();
    expect(t.audio.made[0]?.playing).toBe(false);
    expect(t.byLabel("Play the Voice Clip")).not.toBeNull();

    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    expect(t.api?.voiceClip).toHaveBeenCalledTimes(1);
    expect(t.audio.made.at(-1)?.playing).toBe(true);
  });

  it("goes back to play when the clip ends", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    t.audio.made[0]?.end();
    expect(t.byLabel("Play the Voice Clip")).not.toBeNull();
  });

  it("stops and gives its URL back when the sentence changes", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    const clipUrl = t.audio.made[0]?.url ?? "";
    t.byLabel("Next sentence")?.click();
    expect(t.audio.made[0]?.playing).toBe(false);
    expect(t.blobUrls.revoked).toContain(clipUrl);
    expect(t.blobUrls.live.has(clipUrl)).toBe(false);
  });

  it("says so when the clip cannot be fetched or cannot be played", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 }, voiceClip: { status: "unreachable" } }));
    await t.panel.showWord(1);
    await flush();
    t.byLabel("Play the Voice Clip")?.click();
    await flush();
    expect(t.text()).toContain("The Voice Clip could not be played");

    const broken = setup(undefined, { failToPlay: true });
    await broken.panel.showWord(1);
    await flush();
    broken.byLabel("Play the Voice Clip")?.click();
    await flush();
    expect(broken.text()).toContain("The Voice Clip could not be played");
    expect(broken.byLabel("Play the Voice Clip")).not.toBeNull();
  });

  it("has no play button for a sentence without a clip", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".play")).toBeNull();
  });
});

describe("deleting", () => {
  it("asks inside the panel first, never with the browser's own dialogs", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const alert = vi.spyOn(window, "alert").mockReturnValue();
    const t = setup();
    await t.panel.showWord(1);
    await flush();

    t.buttonNamed("Delete")?.click();
    expect(t.q(".confirm")?.textContent).toContain("Delete this Mined Sentence?");
    expect(t.q(".confirm")?.textContent).toContain("三番目の食べる文。");
    expect(t.api?.deleteMinedSentence).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("keeps the sentence when the Learner chooses Keep", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    t.buttonNamed("Keep")?.click();
    expect(t.q(".confirm")).toBeNull();
    expect(t.api?.deleteMinedSentence).not.toHaveBeenCalled();
    expect(t.q(".sentence")?.textContent).toBe("三番目の食べる文。");
  });

  it("deletes on confirmation and shows the next sentence", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(t.api?.deleteMinedSentence).toHaveBeenCalledWith("s3");
    expect(t.q(".sentence")?.textContent).toBe("二番目の食べる文。");
    expect(t.q(".pager")?.textContent).toContain("1 of 2");
    expect(t.q(".confirm")).toBeNull();
  });

  it("ends on the quiet line when the last sentence is deleted", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 } }));
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(t.text()).toBe("No mined sentences");
  });

  it("keeps the sentence and says so when the delete fails", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [middle, oldest], total: 2 }, delete: { status: "failed" } }));
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(t.q(".error")?.textContent).toBe("The sentence could not be deleted");
    expect(t.q(".sentence")?.textContent).toBe("二番目の食べる文。");
    expect(t.q(".confirm")).toBeNull();
  });

  it("offers to set a new token when the server refuses the delete, and says so when it is unreachable", async () => {
    const refused = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 }, delete: { status: "refused" } }));
    await refused.panel.showWord(1);
    await flush();
    refused.buttonNamed("Delete")?.click();
    refused.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(refused.q(".error")?.textContent).toContain("refused the token");
    refused.buttonNamed("Set Device Token")?.click();
    expect(refused.onSetToken).toHaveBeenCalledTimes(1);

    const down = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 }, delete: { status: "unreachable" } }));
    await down.panel.showWord(1);
    await flush();
    down.buttonNamed("Delete")?.click();
    down.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(down.q(".error")?.textContent).toBe("Companion: cannot reach your server");
  });

  it("disables the buttons while the delete is under way", async () => {
    let finish: () => void = () => undefined;
    const api = fakeApi({ sentences: { status: "ok", sentences: [middle, oldest], total: 2 } });
    api.deleteMinedSentence.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ status: "ok" }))));
    const t = setup(api);
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    expect(t.root.querySelectorAll<HTMLButtonElement>(".confirm button")).toHaveLength(2);
    expect([...t.root.querySelectorAll<HTMLButtonElement>(".confirm button")].every((b) => b.disabled)).toBe(true);
    finish();
    await flush();
    expect(t.q(".sentence")?.textContent).toBe("一番目の食べる文。");
  });
});

describe("deleting, paging and the page's own scripts", () => {
  it("ignores a click on Delete that no Learner made (a script's element.click())", async () => {
    const api = fakeApi({ sentences: { status: "ok", sentences: [newest, middle], total: 2 } });
    const panel = createPanel({ doc: document, api, serverOrigin: ORIGIN, language: "en", onSetToken: vi.fn(), shadowMode: "open" });
    made.push(panel);
    document.body.append(panel.host);
    await panel.showWord(1);
    await flush();
    const root = panel.host.shadowRoot as ShadowRoot;
    const named = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
    // jsdom's click() is untrusted, as a page script's is.
    named("Delete")?.click();
    expect(root.querySelector(".confirm")).toBeNull();
    // A page's script cannot confirm one either.
    expect(api.deleteMinedSentence).not.toHaveBeenCalled();
  });

  it("is a closed shadow root unless a test asks otherwise, so the page's scripts cannot look in", () => {
    const panel = createPanel({ doc: document, api: null, serverOrigin: ORIGIN, language: "en", onSetToken: vi.fn() });
    made.push(panel);
    expect(panel.host.shadowRoot).toBeNull();
  });

  it("disables the pager while a delete is under way", async () => {
    let finish: () => void = () => undefined;
    const api = fakeApi({ sentences: { status: "ok", sentences: [newest, middle, oldest], total: 3 } });
    api.deleteMinedSentence.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({ status: "ok" }))));
    const t = setup(api);
    await t.panel.showWord(1);
    await flush();
    t.byLabel("Next sentence")?.click();
    t.buttonNamed("Delete")?.click();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    expect(t.byLabel("Next sentence")?.hasAttribute("disabled")).toBe(true);
    expect(t.byLabel("Previous sentence")?.hasAttribute("disabled")).toBe(true);
    t.byLabel("Previous sentence")?.click();
    finish();
    await flush();
    // The sentence after the deleted one is on show, and the pager works again.
    expect(t.q(".sentence")?.textContent).toBe("一番目の食べる文。");
    expect(t.q(".pager")?.textContent).toContain("2 of 2");
    expect(t.byLabel("Previous sentence")?.hasAttribute("disabled")).toBe(false);
  });

  it("pages past the sentences it has loaded, and says n of the server's total", async () => {
    const first = Array.from({ length: 200 }, (_, i) => minedSentence({ id: `a${i}`, text: `文${i}。` }));
    const rest = Array.from({ length: 30 }, (_, i) => minedSentence({ id: `b${i}`, text: `続き${i}。` }));
    const api = fakeApi({ sentences: { status: "ok", sentences: first, total: 230 } });
    api.listMinedSentences.mockImplementation(async (_entSeq, offset = 0) =>
      offset === 0 ? { status: "ok", sentences: first, total: 230 } : { status: "ok", sentences: rest, total: 230 },
    );
    const t = setup(api);
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".pager")?.textContent).toContain("1 of 230");
    for (let i = 0; i < 199; i++) t.byLabel("Next sentence")?.click();
    expect(t.q(".pager")?.textContent).toContain("200 of 230");
    expect(t.api?.listMinedSentences).toHaveBeenCalledTimes(1);

    t.byLabel("Next sentence")?.click();
    await flush();
    expect(t.api?.listMinedSentences).toHaveBeenLastCalledWith(1, 200);
    expect(t.q(".sentence")?.textContent).toBe("続き0。");
    expect(t.q(".pager")?.textContent).toContain("201 of 230");
  });
});

describe("when there is nothing to show", () => {
  it.each([
    ["no-token", "Companion: add your Device Token", true],
    ["refused", "Companion: your server refused the token. Set a new one.", true],
    ["unreachable", "Companion: cannot reach your server", false],
    ["failed", "Companion: could not load Mined Sentences", false],
  ] as const)("says it in one line for %s", async (status, line, canSetToken) => {
    const t = setup(fakeApi({ sentences: { status } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.root.querySelectorAll("p")).toHaveLength(1);
    expect(t.text()).toContain(line);
    expect(t.buttonNamed("Set Device Token") !== undefined).toBe(canSetToken);
    expect(t.q("h3")).toBeNull();
  });

  it("lets the Learner set the token from the line, and asks again for the same word when told to", async () => {
    const t = setup(fakeApi({ sentences: { status: "no-token" } }));
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Set Device Token")?.click();
    expect(t.onSetToken).toHaveBeenCalledTimes(1);
    // A failed word is asked again on the next visit without being forced.
    await t.panel.showWord(1);
    expect(t.api?.listMinedSentences).toHaveBeenCalledTimes(2);
  });

  it("says a copy not served by a server cannot work, and a page it could not read", () => {
    const t = setup(null);
    t.panel.showFailure("not-served");
    expect(t.text()).toBe("Companion: install this script from your server’s Connected devices page");
    t.panel.showFailure("failed");
    expect(t.text()).toBe("Companion: could not load Mined Sentences");
  });

  it("says why when the manager withheld the grants, and when the server is not https", () => {
    const t = setup(null);
    t.panel.showFailure("no-grant");
    expect(t.text()).toContain("did not give the script the permissions");
    t.panel.showFailure("insecure");
    expect(t.text()).toContain("which is not https");
    expect(t.text()).toContain(ORIGIN);
  });

  it("calls nothing when there is no API", async () => {
    const t = setup(null);
    await t.panel.showWord(1);
    expect(t.text()).toContain("install this script from your server");
  });
});

describe("the look", () => {
  const css = () => setup().root.querySelector("style")?.textContent ?? "";

  it("reads MaruMori's theme variables, each with a fallback, and writes no colour out", () => {
    const style = css();
    for (const name of ["--card-bg", "--dark-gray", "--medium-gray", "--vocabulary", "--blue-transparent", "--red-transparent", "--purple-transparent", "--modal-background", "--text-2xl", "--transition"]) {
      expect(style, name).toContain(`var(${name},`);
    }
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    expect(style).not.toContain("font-family");
    expect(style).not.toContain("data-theme");
  });

  it("stands still for a Learner who asks for less motion", () => {
    expect(css()).toMatch(/prefers-reduced-motion: reduce\)\s*{[^}]*animation: none/);
  });

  it("is the full card until it is told to be compact, and says which on its host", () => {
    const t = setup();
    expect(t.panel.host.dataset.layout).toBe("full");
    t.panel.setLayout("compact");
    expect(t.panel.host.dataset.layout).toBe("compact");
    expect(css()).toContain(':host([data-layout="compact"])');
    t.panel.setLayout("full");
    expect(t.panel.host.dataset.layout).toBe("full");
  });

  /** The declarations of the rule whose selector starts a line (two spaces in) of the style, from `from` on. */
  const rule = (style: string, selector: string, from = 0) => {
    const start = style.indexOf(`\n  ${selector} {`, from);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    return style.slice(start, style.indexOf("}", start));
  };
  const narrowFrom = (style: string) => style.indexOf("@media (max-width: 560px)");

  it("has a column layout for a review's info area: a Snapshot of 45% of the card, 240px to 340px, stacked on a narrow screen", () => {
    const t = setup();
    t.panel.setLayout("column");
    expect(t.panel.host.dataset.layout).toBe("column");
    const style = css();
    const column = ':host([data-layout="column"])';
    expect(rule(style, column)).toContain("--vjt-thumb: clamp(240px, 45%, 340px)");
    expect(rule(style, column)).toContain("--vjt-flow-max: none");
    // Below 560px every layout's card stops floating: the Snapshot at the card's full width, then the text, then the meta row.
    const narrow = narrowFrom(style);
    expect(narrow).toBeGreaterThan(0);
    expect(rule(style, ".thumb, .thumb-skeleton", narrow)).toMatch(/float: none[^}]*width: 100%/);
    // The heading matches MaruMori's review headings beside it ("Meaning Story": 20px, 500, measured live).
    expect(rule(style, `${column} h3`)).toMatch(/font-size: 20px[^}]*font-weight: 500/);
    // ...and like the rest of that column it is unboxed, with EDIT-style buttons.
    expect(rule(style, `${column} .card`)).toContain("background: none");
    expect(rule(style, `${column} .pager .round, ${column} .actions .pill`)).toMatch(/border-radius: 10px[^}]*background: var\(--vjt-button\)/);
  });

  it("sizes the Snapshot per layout: 30% (240px to 360px) and a readable text width on a word page, 35% (180px to 240px) when compact", () => {
    const style = css();
    const full = rule(style, ":host", style.indexOf("Each layout's own"));
    expect(full).toContain("--vjt-thumb: clamp(240px, 30%, 360px)");
    // Lines stop at the Snapshot, its gap and 46rem of text (46rem alone with no Snapshot).
    expect(full).toContain("--vjt-flow-max: calc(var(--vjt-thumb) + var(--vjt-gap) + 46rem)");
    expect(full).toContain("--vjt-flow-max-bare: 46rem");
    expect(rule(style, ".card.no-thumb")).toContain("--vjt-flow-max: var(--vjt-flow-max-bare)");
    expect(rule(style, ".text")).toContain("max-width: var(--vjt-flow-max)");
    expect(rule(style, ".meta")).toContain("max-width: var(--vjt-flow-max)");
    const compact = rule(style, ':host([data-layout="compact"])');
    expect(compact).toContain("--vjt-thumb: clamp(180px, 35%, 240px)");
    expect(compact).toContain("--vjt-flow-max: none");
    expect(compact).toContain("--vjt-flow-max-bare: none");
  });

  it("floats the Snapshot and the play button for every layout and clears them with the meta row, whole Snapshots", () => {
    const style = css();
    const card = rule(style, ".card");
    expect(card).toContain("display: flow-root");
    expect(card).not.toContain("grid");
    const thumb = rule(style, ".thumb");
    expect(thumb).toContain("float: left");
    expect(thumb).toContain("width: var(--vjt-thumb)");
    expect(thumb).toContain("margin: 0 var(--vjt-gap) 12px 0");
    expect(thumb).toContain("aspect-ratio: 16 / 9");
    expect(rule(style, ".thumb img")).toContain("object-fit: cover");
    expect(rule(style, ".thumb-skeleton")).toContain("float: left");
    expect(rule(style, ".thumb-skeleton")).toContain("width: var(--vjt-thumb)");
    // The play button follows it, 40px, and its margin box is shorter than a line, so only the first line is narrowed.
    const play = rule(style, ".play");
    expect(play).toContain("float: left");
    expect(play).toMatch(/width: 40px; height: 40px/);
    expect(play).toMatch(/margin: [^;]*-20px 0/);
    // The text is plain flow (no flex or grid, which would not run around the floats).
    const text = rule(style, ".text");
    expect(text).not.toMatch(/display: (flex|grid)/);
    expect(rule(style, ".sentence")).not.toMatch(/display: (flex|grid)/);
    expect(rule(style, ".translation")).toContain("display: block");
    // The meta row clears both and spans the card; the buttons sit at its right, notes and the delete question take a line across it.
    const meta = rule(style, ".meta");
    expect(meta).toContain("clear: both");
    expect(meta).toContain("flex-wrap: wrap");
    expect(rule(style, ".actions")).toContain("margin-inline-start: auto");
    expect(rule(style, ".meta > .error, .meta > .thumb-note, .meta > .confirm")).toContain("flex: 1 1 100%");
  });

  it("stacks every layout below 560px with no floats: the Snapshot on top, then the play button beside the text, then the meta row", () => {
    const style = css();
    const narrow = narrowFrom(style);
    expect(rule(style, ".thumb, .thumb-skeleton", narrow)).toMatch(/float: none[^}]*width: 100%[^}]*margin: 0 0 16px/);
    const play = rule(style, ".text[data-voice] > .play", narrow);
    expect(play).toContain("float: none");
    expect(rule(style, ".text[data-voice]", narrow)).toContain("grid-template-columns: 40px minmax(0, 1fr)");
    expect(rule(style, ".card", narrow)).toContain("--vjt-flow-max: none");
    // Nothing in the narrow rules floats anything.
    expect(style.slice(narrow)).not.toMatch(/float: (left|right)/);
  });

  it("lets long text wrap and never clamps it, and keeps a long Source to one line (its full text is its title) on a wide card", () => {
    const style = css();
    expect(rule(style, ".sentence")).toContain("overflow-wrap: anywhere");
    expect(rule(style, ".translation > span")).toContain("overflow-wrap: anywhere");
    expect(style).not.toContain("line-clamp");
    expect(rule(style, ".source.pill")).toMatch(/text-overflow: ellipsis[^}]*white-space: nowrap/);
    // On a narrow screen the Source wraps instead.
    expect(rule(style, ".source.pill", narrowFrom(style))).toContain("white-space: normal");
  });
});

describe("the section", () => {
  it("is headed like MaruMori's own sections, with the product's name muted after the title", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.q("h3")?.textContent).toBe("Mined Sentences");
    expect(t.q(".title .origin")?.textContent).toBe("(Virtual Japan Tutor)");
    expect(t.q(".head .pager")).not.toBeNull();
    expect(t.q(".card")).not.toBeNull();
  });

  it("draws the pager's arrows, the Snapshot's close and the play button as inline SVG, not text", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    for (const label of ["Previous sentence", "Next sentence", "Play the Voice Clip"]) {
      const button = t.byLabel(label);
      expect(button?.querySelector("svg")?.getAttribute("aria-hidden"), label).toBe("true");
      expect(button?.textContent, label).toBe("");
    }
    t.q(".thumb")?.click();
    expect(t.byLabel("Close the Snapshot")?.querySelector("svg")).not.toBeNull();
  });

  it("marks the Target Word as a keyword chip, the Source as a pill, and the actions as pills", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.q("mark")?.textContent).toBe("食べる");
    expect(t.q("p.source")?.classList.contains("pill")).toBe(true);
    expect(t.q("a.pill.blue")?.textContent).toBe("Edit in Mining Library");
    expect(t.buttonNamed("Delete")?.className).toBe("pill red");
  });

  it("draws the card as three parts: the floated Snapshot, the text flowing around it, and a meta row with the Source and the buttons under both", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    const card = t.q(".card") as HTMLElement;
    expect([...card.children].map((c) => c.className)).toEqual(["thumb", "text", "meta"]);
    const meta = t.q(".meta") as HTMLElement;
    expect([...meta.children].map((c) => c.className)).toEqual(["source pill purple", "actions"]);
    expect(t.q(".text .sentence")).not.toBeNull();
    expect(t.q(".text > .play")).not.toBeNull();
    expect(t.q(".text[data-voice]")).not.toBeNull();
    expect(t.q(".text > .translation")).not.toBeNull();
    // The play button comes first, so it floats right after the Snapshot; the text is plain paragraphs after it.
    expect([...(t.q(".text") as HTMLElement).children].map((c) => c.className)).toEqual(["play", "sentence", "translation blurred"]);
    expect(t.q(".meta .actions a.pill.blue")).not.toBeNull();
    expect(t.q(".source")?.getAttribute("title")).toBe("Show C");
    // Whatever the layout, the DOM is the same.
    t.panel.setLayout("column");
    expect([...(t.q(".card") as HTMLElement).children].map((c) => c.className)).toEqual(["thumb", "text", "meta"]);
    t.panel.setLayout("compact");
    expect([...(t.q(".card") as HTMLElement).children].map((c) => c.className)).toEqual(["thumb", "text", "meta"]);
  });

  it("puts the delete question, its failure and the voice failure in the meta row, across the card", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 }, delete: { status: "failed" } }));
    await t.panel.showWord(1);
    await flush();
    t.buttonNamed("Delete")?.click();
    expect(t.q(".meta .confirm")).not.toBeNull();
    expect(t.q(".text .confirm")).toBeNull();
    t.q<HTMLButtonElement>('.confirm button[data-focus="confirm-delete"]')?.click();
    await flush();
    expect(t.q(".meta > .error")).not.toBeNull();
    expect(t.q(".meta .actions")).not.toBeNull();
  });

  it("gives the text the whole card when there is no Snapshot, and says so when it could not be loaded", async () => {
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [middle], total: 1 } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".card")?.classList.contains("no-thumb")).toBe(true);
    expect([...(t.q(".card") as HTMLElement).children].map((c) => c.className)).toEqual(["text", "meta"]);

    const api = fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 } });
    api.snapshot.mockResolvedValue({ status: "failed" });
    const failed = setup(api);
    await failed.panel.showWord(1);
    await flush();
    expect(failed.q(".card")?.classList.contains("no-thumb")).toBe(true);
    expect(failed.q(".meta > .thumb-note")).not.toBeNull();
  });

  it("keeps a very long unbroken sentence and Source inside the card's markup (wrapped, not clamped)", async () => {
    const long = minedSentence({ id: "s9", text: "あ".repeat(200), source: "https://example.com/" + "a".repeat(150), translation: "x".repeat(200), hasVoiceClip: true });
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [long], total: 1 } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".sentence")?.textContent).toHaveLength(200);
    expect(t.q(".translation > span")?.textContent).toHaveLength(200);
    expect(t.q(".source")?.getAttribute("title")).toContain("a".repeat(150));
    expect(t.q(".text > .play")).not.toBeNull();
  });

  it("holds the Snapshot's place with a placeholder while it loads", async () => {
    let release: () => void = () => undefined;
    const api = fakeApi({ sentences: { status: "ok", sentences: [newest], total: 1 } });
    api.snapshot.mockImplementation(() => new Promise((resolve) => (release = () => resolve(bytes(1)))));
    const t = setup(api);
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".thumb-skeleton")).not.toBeNull();
    expect(t.q(".thumb")).toBeNull();
    release();
    await flush();
    expect(t.q(".thumb-skeleton")).toBeNull();
    expect(t.q(".thumb")).not.toBeNull();
  });

  it("makes the translation a paragraph with role button, so it flows around the floats: Enter and Space toggle it, never a stray <button> in the text", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    const reveal = () => t.q(".translation") as HTMLElement;
    expect(reveal().tagName).toBe("P");
    expect(reveal().getAttribute("role")).toBe("button");
    expect(reveal().tabIndex).toBe(0);
    expect(reveal().getAttribute("aria-label")).toBe("Translation");
    expect(reveal().getAttribute("aria-pressed")).toBe("false");
    expect(reveal().querySelector("span")?.getAttribute("lang")).toBe("en");
    // The only button in the text is the play button.
    expect([...t.root.querySelectorAll(".text button")].map((b) => b.className)).toEqual(["play"]);
    expect(t.q(".text > .translation button")).toBeNull();

    const press = (key: string, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra });
      reveal().dispatchEvent(event);
      return event;
    };
    const enter = press("Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(reveal().getAttribute("aria-pressed")).toBe("true");
    expect(reveal().classList.contains("blurred")).toBe(false);
    press(" ");
    expect(reveal().getAttribute("aria-pressed")).toBe("false");
    expect(reveal().classList.contains("blurred")).toBe(true);
    // Other keys, a held key and shortcuts do nothing.
    press("a");
    press("Enter", { repeat: true });
    press("Enter", { ctrlKey: true });
    expect(reveal().getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the focus on the translation after it is toggled by key", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    (t.q(".translation") as HTMLElement).focus();
    t.q(".translation")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(t.root.activeElement?.classList.contains("translation")).toBe(true);
  });

  it("hints that the translation is hidden until it is shown", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".translation .hint")).not.toBeNull();
    t.q(".translation")?.click();
    expect(t.q(".translation .hint")).toBeNull();
  });

  it("puts the Set Device Token action in the note as a blue pill", async () => {
    const t = setup(fakeApi({ sentences: { status: "no-token" } }));
    await t.panel.showWord(1);
    await flush();
    expect(t.q(".card.note button.pill.blue")?.textContent).toBe("Set Device Token");
  });
});

describe("keys pressed in the panel", () => {
  it("never reach MaruMori's own shortcuts, where Enter moves a review on", async () => {
    const t = setup();
    await t.panel.showWord(1);
    await flush();
    const seen: string[] = [];
    const listen = (event: KeyboardEvent) => seen.push(`${event.type}:${event.key}`);
    for (const type of ["keydown", "keyup", "keypress"] as const) document.addEventListener(type, listen);
    try {
      for (const selector of [".translation", ".play", ".actions a"]) {
        for (const type of ["keydown", "keypress", "keyup"]) {
          t.q(selector)?.dispatchEvent(new KeyboardEvent(type, { key: "Enter", bubbles: true, composed: true, cancelable: true }));
        }
      }
      expect(seen).toEqual([]);
      // The translation still toggled: the panel handles its own keys before stopping them.
      expect(t.q(".translation")?.getAttribute("aria-pressed")).toBe("true");
    } finally {
      for (const type of ["keydown", "keyup", "keypress"] as const) document.removeEventListener(type, listen);
    }
  });
});

describe("the Interface Language", () => {
  it("speaks Japanese when asked, and changes live", async () => {
    const t = setup(undefined, { language: "ja" });
    await t.panel.showWord(1);
    await flush();
    expect(t.q("h3")?.textContent).toBe("採集した文");
    expect(t.q(".pager")?.textContent).toContain("3文中1文目");
    expect(t.q("a.pill")?.textContent).toBe("採集ライブラリで編集");

    t.panel.setLanguage("en");
    expect(t.q("h3")?.textContent).toBe("Mined Sentences");
  });

  it("draws furigana as ruby for Japanese with furigana, and not otherwise", async () => {
    const furigana = setup(undefined, { language: "ja-furigana" });
    await furigana.panel.showWord(1);
    await flush();
    const ruby = furigana.q("h3 ruby");
    expect(ruby?.firstChild?.textContent).toBe("採集");
    expect(ruby?.querySelector("rt")?.textContent).toBe("さいしゅう");
    furigana.panel.destroy();

    const plain = setup(undefined, { language: "ja" });
    await plain.panel.showWord(1);
    await flush();
    expect(plain.q("ruby")).toBeNull();
  });

  it("names its buttons in the language too", async () => {
    const t = setup(undefined, { language: "ja" });
    await t.panel.showWord(1);
    await flush();
    expect(t.byLabel("次の文")).not.toBeNull();
    expect(t.byLabel("音声を再生する")).not.toBeNull();
  });
});

describe("the host", () => {
  it("is one element with a shadow root, found by its id, and never carries the page's styles", () => {
    const t = setup();
    expect(document.getElementById(PANEL_ID)).toBe(t.panel.host);
    expect(t.panel.host.shadowRoot?.mode).toBe("open");
  });

  it("goes off the page when destroyed", async () => {
    const t = setup();
    await t.panel.showWord(1);
    t.panel.destroy();
    expect(document.getElementById(PANEL_ID)).toBeNull();
  });
});

describe("a preloaded word", () => {
  const sentences = [newest, middle, oldest];
  const loaded = (overrides: Partial<Preload> = {}): Preload => ({
    list: Promise.resolve({ status: "ok", sentences, total: 3 }),
    snapshot: Promise.resolve({ id: "s3", result: bytes(5, 6, 7) }),
    ...overrides,
  });

  it("draws from what was loaded without asking the server for the list or the first Snapshot, and makes its own blob URL", async () => {
    const t = setup();
    await t.panel.showWord(1358280, false, loaded());
    await flush();
    expect(t.text()).toContain("三番目の食べる文。");
    expect(t.api?.listMinedSentences).not.toHaveBeenCalled();
    expect(t.api?.snapshot).not.toHaveBeenCalled();
    expect(t.blobUrls.made).toHaveLength(1);
    expect(t.q<HTMLImageElement>(".thumb img")?.src).toBe(t.blobUrls.made[0]);
  });

  it("is the panel's to give back: its URL is revoked when the sentence changes, and the bytes stay usable", async () => {
    const t = setup();
    const preload = loaded();
    await t.panel.showWord(1358280, false, preload);
    await flush();
    const first = t.blobUrls.made[0];
    t.byLabel("Next sentence")?.click();
    expect(t.blobUrls.revoked).toEqual([first]);
    t.panel.clear();
    expect(t.blobUrls.live.size).toBe(0);
    // The same preload again (the word asked a second time) makes a new URL from the same bytes.
    await t.panel.showWord(1358280, false, preload);
    await flush();
    expect(t.blobUrls.made).toHaveLength(2);
    expect(t.blobUrls.live.size).toBe(1);
    expect(t.api?.snapshot).not.toHaveBeenCalled();
  });

  it("waits, with its skeleton, for a list that is still loading", async () => {
    const t = setup();
    let arrive: (result: Awaited<Preload["list"]>) => void = () => undefined;
    const list = new Promise<Awaited<Preload["list"]>>((resolve) => (arrive = resolve));
    const shown = t.panel.showWord(1358280, false, loaded({ list }));
    expect(t.q(".loading")).not.toBeNull();
    arrive({ status: "ok", sentences, total: 3 });
    await shown;
    await flush();
    expect(t.text()).toContain("三番目の食べる文。");
    expect(t.api?.listMinedSentences).not.toHaveBeenCalled();
  });

  it("asks once more, the normal way, when the preload failed, and says nothing of the first failure", async () => {
    const t = setup();
    await t.panel.showWord(1358280, false, loaded({ list: Promise.resolve({ status: "unreachable" }), snapshot: Promise.resolve(null) }));
    await flush();
    expect(t.api?.listMinedSentences).toHaveBeenCalledTimes(1);
    expect(t.text()).toContain("三番目の食べる文。");
  });

  it("shows the error when that one more try fails too", async () => {
    const api = fakeApi({ sentences: { status: "unreachable" } });
    const t = setup(api);
    await t.panel.showWord(1358280, false, loaded({ list: Promise.resolve({ status: "unreachable" }), snapshot: Promise.resolve(null) }));
    expect(api.listMinedSentences).toHaveBeenCalledTimes(1);
    expect(t.text()).toBe("Companion: cannot reach your server");
  });

  it("draws the text before a preloaded Snapshot that is still loading, and uses it when it arrives", async () => {
    const t = setup();
    let arrive: (value: Awaited<Preload["snapshot"]>) => void = () => undefined;
    const snapshot = new Promise<Awaited<Preload["snapshot"]>>((resolve) => (arrive = resolve));
    await t.panel.showWord(1358280, false, loaded({ snapshot }));
    await flush();
    expect(t.text()).toContain("三番目の食べる文。");
    expect(t.q(".thumb-skeleton")).not.toBeNull();
    arrive({ id: "s3", result: bytes(1) });
    await flush();
    expect(t.q(".thumb img")).not.toBeNull();
    expect(t.api?.snapshot).not.toHaveBeenCalled();
  });

  it.each([
    ["failed", Promise.resolve({ id: "s3", result: { status: "failed" } as const })],
    ["missing", Promise.resolve(null)],
    ["for another sentence", Promise.resolve({ id: "s2", result: bytes(1) })],
  ])("fetches the Snapshot the normal way when the preloaded one is %s, without holding the text back", async (_name, snapshot) => {
    const t = setup();
    await t.panel.showWord(1358280, false, loaded({ snapshot }));
    expect(t.text()).toContain("三番目の食べる文。");
    await flush();
    expect(t.api?.snapshot).toHaveBeenCalledTimes(1);
    expect(t.api?.snapshot).toHaveBeenCalledWith("s3");
    expect(t.q(".thumb img")).not.toBeNull();
  });

  it("uses a preloaded Snapshot only for the sentence it was loaded for: the next sentence's is fetched when paged to", async () => {
    const withSnapshot = minedSentence({ id: "s2", text: "二番目の食べる文。", hasSnapshot: true });
    const t = setup(fakeApi({ sentences: { status: "ok", sentences: [newest, withSnapshot], total: 2 } }));
    await t.panel.showWord(
      1358280,
      false,
      loaded({ list: Promise.resolve({ status: "ok", sentences: [newest, withSnapshot], total: 2 }) }),
    );
    await flush();
    t.byLabel("Next sentence")?.click();
    await flush();
    expect(t.api?.snapshot).toHaveBeenCalledTimes(1);
    expect(t.api?.snapshot).toHaveBeenCalledWith("s2");
  });

  it("tells whoever keeps the word's list that one of its sentences was deleted", async () => {
    const api = fakeApi({ sentences: { status: "ok", sentences, total: 3 } });
    const blobUrls = fakeBlobUrls();
    const onSentenceDeleted = vi.fn();
    const panel = createPanel({
      doc: document,
      api,
      serverOrigin: ORIGIN,
      language: "en",
      onSetToken: vi.fn(),
      onSentenceDeleted,
      blobUrls,
      shadowMode: "open",
      isUserEvent: () => true,
    });
    made.push(panel);
    document.body.append(panel.host);
    await panel.showWord(1358280, false, loaded());
    await flush();
    const root = panel.host.shadowRoot as ShadowRoot;
    [...root.querySelectorAll("button")].find((b) => b.textContent === "Delete")?.click();
    root.querySelector<HTMLButtonElement>(".confirm button.solid")?.click();
    await flush();
    expect(api.deleteMinedSentence).toHaveBeenCalledWith("s3");
    expect(onSentenceDeleted).toHaveBeenCalledWith(1358280);
  });

  it("does not tell anyone when the deletion failed", async () => {
    const api = fakeApi({ sentences: { status: "ok", sentences, total: 3 }, delete: { status: "unreachable" } });
    const onSentenceDeleted = vi.fn();
    const panel = createPanel({
      doc: document,
      api,
      serverOrigin: ORIGIN,
      language: "en",
      onSetToken: vi.fn(),
      onSentenceDeleted,
      blobUrls: fakeBlobUrls(),
      shadowMode: "open",
      isUserEvent: () => true,
    });
    made.push(panel);
    document.body.append(panel.host);
    await panel.showWord(1358280);
    await flush();
    const root = panel.host.shadowRoot as ShadowRoot;
    [...root.querySelectorAll("button")].find((b) => b.textContent === "Delete")?.click();
    root.querySelector<HTMLButtonElement>(".confirm button.solid")?.click();
    await flush();
    expect(onSentenceDeleted).not.toHaveBeenCalled();
  });
});
