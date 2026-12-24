// The Mining Library page (issue #151), driven the way a Learner drives it: the
// real hooks and components over the stateful fake API (test/fakeApi.ts). The
// browser's object URLs, decoder and canvas are stand-ins that record what they
// were given; the picture conversion itself is tested in snapshotImage.test.ts.
import { createMemoryRouter, RouterProvider } from "react-router";
import { createApiClient, type MinedSentence } from "@vjt/api-client";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeApi, type FakeApi, type FakeApiOptions } from "../test/fakeApi.ts";
import { currentLocation, renderAppAt } from "../test/renderApp.tsx";
import { MiningLibrary } from "./MiningLibrary.tsx";

// Radix dialogs measure through ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const WORDS = { 学校: 101, 行く: 102, 毎日: 103, 食べる: 104 };

function mined(n: number, over: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    text: `毎日学校に行く${n}。`,
    source: "",
    targets: [{ entSeq: 101, spelling: "学校" }],
    translation: `I go to school every day ${n}.`,
    hasSnapshot: false,
    hasVoiceClip: false,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

let api: FakeApi;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  URL.createObjectURL = () => "blob:snapshot";
  URL.revokeObjectURL = () => undefined;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderLibrary(
  sentences: MinedSentence[],
  opts: { path?: string; api?: FakeApiOptions; holdReread?: Promise<void> } = {},
) {
  api = fakeApi({ mined: sentences, miningWords: WORDS, ...opts.api });
  const { holdReread } = opts;
  // Holds each re-read of a single Mined Sentence until the test releases it.
  const client = holdReread
    ? createApiClient({
        baseUrl: "http://api.test",
        fetch: async (req) => {
          if (req.method === "GET" && /^\/mining\/sentences\/[^/]+$/.test(new URL(req.url).pathname)) await holdReread;
          return api.fetch(req);
        },
      })
    : api.client;
  const router = createMemoryRouter(
    [
      { path: "/mining", element: <MiningLibrary client={client} translationDelaysMs={[20, 20]} /> },
      { path: "/settings/:section", element: <p>settings page</p> },
    ],
    { initialEntries: [opts.path ?? "/mining"] },
  );
  return { router, ...render(<RouterProvider router={router} />) };
}

const rowOf = (n: number) => screen.findByTestId(`mined-card-${mined(n).id}`);
const calls = (method: string, path: string) => api.calls.filter((c) => c.method === method && c.path === path);

async function openMenu(n: number, item: "menu-edit" | "menu-delete" | "menu-retranslate") {
  await userEvent.click(await screen.findByTestId(`mined-menu-${mined(n).id}`));
  await userEvent.click(await screen.findByTestId(item));
}

describe("Mining Library: browsing", () => {
  it("lists the Mined Sentences newest first with their Target Words, Source and blurred translation", async () => {
    renderLibrary([
      mined(2, { source: "Some Game", targets: [{ entSeq: 101, spelling: "学校" }, { entSeq: 102, spelling: "行く" }] }),
      mined(1),
    ]);
    expect(await screen.findByRole("heading", { name: "Mining Library" })).toBeTruthy();
    const items = await screen.findAllByTestId(/^mined-card-/);
    expect(items).toHaveLength(2);
    const first = within(items[0]!);
    expect(items[0]!.querySelector("p[lang=ja]")?.textContent).toBe("毎日学校に行く2。");
    expect(first.getByText("Source: Some Game")).toBeTruthy();
    // The word is highlighted in the sentence, and is also a chip.
    expect(items[0]!.querySelector("mark")?.textContent).toBe("学校");
    expect(first.getByRole("button", { name: "Show only Mined Sentences with 行く" })).toBeTruthy();
    // The translation is there and blurred until revealed.
    expect(first.getByText("I go to school every day 2.").className).toContain("blur");
    await userEvent.click(first.getByRole("button", { name: "Translation" }));
    expect(first.getByText("I go to school every day 2.").className).not.toContain("blur");
    // The page asked for the first page of everything.
    expect(calls("GET", "/mining/sentences")[0]?.search).toBe("limit=20&offset=0");
  });

  it("shows a Snapshot thumbnail only for a sentence that has one", async () => {
    renderLibrary([mined(2, { hasSnapshot: true }), mined(1)]);
    const withPicture = await rowOf(2);
    expect(await within(withPicture).findByRole("button", { name: "Enlarge the Snapshot" })).toBeTruthy();
    expect(within(await rowOf(1)).queryByRole("button", { name: "Enlarge the Snapshot" })).toBeNull();
    expect(calls("GET", `/mining/sentences/${mined(2).id}/snapshot`)).toHaveLength(1);
  });

  it("pages like the Story Library", async () => {
    renderLibrary(Array.from({ length: 25 }, (_, i) => mined(i + 1)));
    expect(await screen.findByTestId("mining-page-summary")).toHaveProperty("textContent", "1-20 of 25");
    expect((screen.getByTestId("pager-newer") as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByTestId("pager-older"));
    await waitFor(() => expect(screen.getByTestId("mining-page-summary").textContent).toBe("21-25 of 25"));
    expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(5);
    expect(calls("GET", "/mining/sentences").at(-1)?.search).toBe("limit=20&offset=20");
    await userEvent.click(screen.getByTestId("pager-newer"));
    await waitFor(() => expect(screen.getByTestId("mining-page-summary").textContent).toBe("1-20 of 25"));
  });

  it("says so when there is nothing mined yet, and offers to add one", async () => {
    renderLibrary([]);
    const empty = await screen.findByTestId("mining-empty");
    expect(within(empty).getByText(/No Mined Sentences yet/)).toBeTruthy();
    await userEvent.click(within(empty).getByRole("button", { name: "Add sentence" }));
    expect(await screen.findByTestId("add-sentence-dialog")).toBeTruthy();
  });

  it("shows a failed read with a way to try again", async () => {
    api = fakeApi({ mined: [mined(1)] });
    let down = true;
    const failing = createApiClient({
      baseUrl: "http://api.test",
      fetch: (req) =>
        down && new URL(req.url).pathname === "/mining/sentences"
          ? Promise.resolve(Response.json({ code: "internal", message: "mining down" }, { status: 500 }))
          : api.fetch(req),
    });
    const router = createMemoryRouter([{ path: "/mining", element: <MiningLibrary client={failing} /> }], {
      initialEntries: ["/mining"],
    });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText(/Could not load the Mined Sentences — mining down/)).toBeTruthy();
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByTestId("mining-list")).toBeTruthy();
  });
});

describe("Mining Library: filters", () => {
  const library = () => [
    mined(4, { source: "Some Game", targets: [{ entSeq: 102, spelling: "行く" }] }),
    mined(3, { source: "Some Show" }),
    mined(2, { source: "Some Game" }),
    mined(1),
  ];

  it("offers the Sources with their counts, including No Source", async () => {
    renderLibrary(library());
    await screen.findByTestId("mining-list");
    const select = screen.getByTestId("source-filter") as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "All Sources",
      "Some Game (2)",
      "Some Show (1)",
      "No Source (1)",
    ]);
  });

  it("filters by Source through the URL, and by No Source with an empty value", async () => {
    const { router } = renderLibrary(library());
    await screen.findByTestId("mining-list");
    const select = screen.getByTestId("source-filter") as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBeGreaterThan(1));

    await userEvent.selectOptions(select, "Some Game (2)");
    await waitFor(() => expect(currentLocation(router)).toBe("/mining?source=Some+Game"));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(2));
    expect(calls("GET", "/mining/sentences").at(-1)?.search).toBe("source=Some+Game&limit=20&offset=0");

    await userEvent.selectOptions(select, "No Source (1)");
    await waitFor(() => expect(currentLocation(router)).toBe("/mining?source="));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(1));
    // An empty Source is sent present and empty: it means "no Source", not "no filter".
    expect(calls("GET", "/mining/sentences").at(-1)?.search).toBe("source=&limit=20&offset=0");

    await userEvent.selectOptions(select, "All Sources");
    await waitFor(() => expect(currentLocation(router)).toBe("/mining"));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(4));
  });

  it("starts on the view the URL names", async () => {
    renderLibrary(library(), { path: "/mining?source=Some+Show" });
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(1));
    expect((screen.getByTestId("source-filter") as HTMLSelectElement).value).toBe("src:Some Show");
  });

  it("filters by word when a Target Word chip is clicked, and clears it", async () => {
    const { router } = renderLibrary(library());
    const first = await rowOf(4);
    await userEvent.click(within(first).getByRole("button", { name: "Show only Mined Sentences with 行く" }));
    await waitFor(() => expect(currentLocation(router)).toBe("/mining?word=102"));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(1));
    expect(calls("GET", "/mining/sentences").at(-1)?.search).toBe("entSeq=102&limit=20&offset=0");
    const chip = await screen.findByTestId("word-filter");
    expect(chip.textContent).toContain("Word: 行く");

    await userEvent.click(within(chip).getByRole("button", { name: "Show every word" }));
    await waitFor(() => expect(currentLocation(router)).toBe("/mining"));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(4));
    expect(screen.queryByTestId("word-filter")).toBeNull();
  });

  it("combines the word and Source filters", async () => {
    const { router } = renderLibrary(library(), { path: "/mining?word=101&source=Some+Game" });
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(1));
    expect(currentLocation(router)).toBe("/mining?word=101&source=Some+Game");
    expect(calls("GET", "/mining/sentences").at(-1)?.search).toBe("entSeq=101&source=Some+Game&limit=20&offset=0");
  });

  it("explains a filter with no results and clears it", async () => {
    const { router } = renderLibrary(library(), { path: "/mining?word=999" });
    const empty = await screen.findByTestId("mining-empty");
    expect(within(empty).getByText("No Mined Sentences match these filters.")).toBeTruthy();
    await userEvent.click(within(empty).getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(currentLocation(router)).toBe("/mining"));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(4));
  });
});

describe("Mining Library: edit", () => {
  it("edits the text, re-tokenizes it and sends only what changed", async () => {
    renderLibrary([mined(1, { text: "毎日学校に行く。" })]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    const text = within(dialog).getByLabelText("Sentence") as HTMLTextAreaElement;
    expect(text.value).toBe("毎日学校に行く。");
    // The current words are picked, and the sentence's words can be clicked.
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "学校", pressed: true })).toBeTruthy());
    expect(within(dialog).getByRole("button", { name: "行く", pressed: false })).toBeTruthy();

    await userEvent.click(within(dialog).getByRole("button", { name: "行く" }));
    expect(within(dialog).getByRole("button", { name: "行く", pressed: true })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Remove the Target Word 行く" })).toBeTruthy();

    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)).toHaveLength(1));
    expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)[0]?.body).toEqual({
      targets: [
        { entSeq: 101, spelling: "学校" },
        { entSeq: 102, spelling: "行く" },
      ],
    });
    await waitFor(() => expect(screen.queryByTestId("edit-sentence-dialog")).toBeNull());
    const row = await rowOf(1);
    expect(within(row).getByRole("button", { name: "Show only Mined Sentences with 行く" })).toBeTruthy();
  });

  it("splits the sentence again when its text changes, and sends the spelling as it appears", async () => {
    renderLibrary([mined(1, { text: "毎日学校に行く。" })]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    const text = within(dialog).getByLabelText("Sentence");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "学校", pressed: true })).toBeTruthy());

    await userEvent.clear(text);
    await userEvent.click(text);
    await userEvent.paste("毎日食べる。");
    const eat = await within(dialog).findByRole("button", { name: "食べる" });
    await userEvent.click(eat);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)).toHaveLength(1));
    expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)[0]?.body).toEqual({
      text: "毎日食べる。",
      targets: [
        { entSeq: 101, spelling: "学校" },
        { entSeq: 104, spelling: "食べる" },
      ],
    });
    // The server dropped the translation of the changed text.
    await waitFor(() => expect(within(screen.getByTestId(`mined-card-${mined(1).id}`)).getByText("No translation yet")).toBeTruthy());
  });

  it("changes the Source", async () => {
    renderLibrary([mined(1)]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    await userEvent.type(within(dialog).getByLabelText("Source (optional)"), "A Show");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)[0]?.body).toEqual({ source: "A Show" }));
    expect(await within(await rowOf(1)).findByText("Source: A Show")).toBeTruthy();
  });

  it("does not offer Save until something has changed", async () => {
    renderLibrary([mined(1)]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the duplicate it would have made, and changes nothing", async () => {
    renderLibrary([mined(2, { text: "別の文。" }), mined(1, { text: "同じ文。" })]);
    await openMenu(2, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    const text = within(dialog).getByLabelText("Sentence");
    await userEvent.clear(text);
    await userEvent.click(text);
    await userEvent.paste("同じ文。");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("You already have a Mined Sentence with this text and Source");
    expect(alert.textContent).toContain("同じ文。");
    // The dialog stays open so the Learner can change the text again.
    expect(screen.getByTestId("edit-sentence-dialog")).toBeTruthy();
    expect(api.mining.sentences.find((s) => s.id === mined(2).id)?.text).toBe("別の文。");
  });

  it("stops offering more words at the 50 Target Words a sentence can have", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ entSeq: 2000 + i, spelling: `語${i}` }));
    renderLibrary([mined(1, { text: "毎日学校に行く。", targets: fifty })]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    const school = await within(dialog).findByRole("button", { name: "学校" });
    expect((school as HTMLButtonElement).disabled).toBe(true);
    // Taking one back frees a place.
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove the Target Word 語0" }));
    expect((school as HTMLButtonElement).disabled).toBe(false);
  });

  it("asks before saving with no Target Word left, because that deletes the sentence", async () => {
    renderLibrary([mined(2), mined(1)]);
    await openMenu(1, "menu-edit");
    const dialog = await screen.findByTestId("edit-sentence-dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove the Target Word 学校" }));
    expect(within(dialog).getByText("No Target Words picked yet.")).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    const confirm = await screen.findByTestId("empty-targets-dialog");
    expect(within(confirm).getByText(/saving deletes it with its Snapshot and Voice Clip/)).toBeTruthy();
    expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)).toHaveLength(0);

    // Keep: back to the edit, nothing sent.
    await userEvent.click(within(confirm).getByRole("button", { name: "Keep" }));
    expect(await screen.findByTestId("edit-sentence-dialog")).toBeTruthy();
    expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)).toHaveLength(0);

    await userEvent.click(within(screen.getByTestId("edit-sentence-dialog")).getByRole("button", { name: "Save" }));
    await userEvent.click(within(await screen.findByTestId("empty-targets-dialog")).getByRole("button", { name: "Delete the sentence" }));
    await waitFor(() => expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)).toHaveLength(1));
    expect(calls("PATCH", `/mining/sentences/${mined(1).id}`)[0]?.body).toEqual({ targets: [] });
    await waitFor(() => expect(screen.queryByTestId(`mined-card-${mined(1).id}`)).toBeNull());
    expect(screen.getByTestId(`mined-card-${mined(2).id}`)).toBeTruthy();
  });
});

describe("Mining Library: delete", () => {
  it("asks first, and deletes only on confirmation", async () => {
    renderLibrary([mined(2), mined(1)]);
    await openMenu(1, "menu-delete");
    const dialog = await screen.findByTestId("delete-sentence-dialog");
    expect(dialog.textContent).toContain("毎日学校に行く1。");
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    expect(calls("DELETE", `/mining/sentences/${mined(1).id}`)).toHaveLength(0);
    expect(screen.getByTestId(`mined-card-${mined(1).id}`)).toBeTruthy();

    await openMenu(1, "menu-delete");
    await userEvent.click(within(await screen.findByTestId("delete-sentence-dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByTestId(`mined-card-${mined(1).id}`)).toBeNull());
    expect(calls("DELETE", `/mining/sentences/${mined(1).id}`)).toHaveLength(1);
    expect(screen.queryByTestId("delete-sentence-dialog")).toBeNull();
    // The Sources are read again: the counts follow the delete.
    await waitFor(() => expect(calls("GET", "/mining/sources").length).toBeGreaterThan(1));
  });

  it("does not say there is nothing mined, or show an impossible range, while it steps back a page", async () => {
    renderLibrary(Array.from({ length: 21 }, (_, i) => mined(21 - i)));
    await screen.findByTestId("mining-page-summary");
    await userEvent.click(screen.getByTestId("pager-older"));
    await waitFor(() => expect(screen.getByTestId("mining-page-summary").textContent).toBe("21-21 of 21"));

    // Watch every change of the page from the delete until it has settled on page one.
    const seen: string[] = [];
    const watch = () => {
      if (screen.queryByTestId("mining-empty")) seen.push("empty state");
      const range = screen.queryByTestId("mining-page-summary")?.textContent;
      if (range === "21-20 of 20") seen.push(range);
    };
    const observer = new MutationObserver(watch);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    await openMenu(1, "menu-delete");
    await userEvent.click(within(await screen.findByTestId("delete-sentence-dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getAllByTestId(/^mined-card-/)).toHaveLength(20));
    observer.disconnect();
    expect(seen).toEqual([]);
  });

  it("keeps the sentence and says why when the delete fails", async () => {
    renderLibrary([mined(1)]);
    // The sentence is gone on the server already: a delete is a 404.
    await screen.findByTestId("mining-list");
    api.mining.sentences.length = 0;
    await openMenu(1, "menu-delete");
    await userEvent.click(within(await screen.findByTestId("delete-sentence-dialog")).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByTestId("delete-sentence-dialog");
    expect((await within(dialog).findByRole("alert")).textContent).toBe("not found");
    expect(screen.getByTestId(`mined-card-${mined(1).id}`)).toBeTruthy();
  });
});

describe("Mining Library: translations", () => {
  it("asks for a translation when there is none, and shows it", async () => {
    renderLibrary([mined(1, { translation: null })]);
    const row = await rowOf(1);
    expect(within(row).getByText("No translation yet")).toBeTruthy();
    await userEvent.click(within(row).getByTestId("ask-translation"));
    expect(await within(row).findByText("Translated: 毎日学校に行く1。")).toBeTruthy();
    expect(calls("POST", `/mining/sentences/${mined(1).id}/translation`)).toHaveLength(1);
    expect(within(row).queryByTestId("ask-translation")).toBeNull();
  });

  it("can ask again from the menu for a fresh translation", async () => {
    renderLibrary([mined(1)]);
    await openMenu(1, "menu-retranslate");
    expect(await within(await rowOf(1)).findByText("Translated: 毎日学校に行く1。")).toBeTruthy();
    expect(within(await rowOf(1)).queryByText("I go to school every day 1.")).toBeNull();
  });

  it("says no AI Provider is assigned to the story task, with a link to Settings", async () => {
    const { router } = renderLibrary([mined(1, { translation: null })]);
    api.mining.translateAnswer = "not_assigned";
    const row = await rowOf(1);
    await userEvent.click(within(row).getByTestId("ask-translation"));
    const note = await within(row).findByTestId("translation-not-assigned");
    expect(note.textContent).toContain("Assign a story AI Provider in Settings");
    await userEvent.click(within(note).getByRole("link", { name: "Open AI Provider settings" }));
    await waitFor(() => expect(currentLocation(router)).toBe("/settings/ai"));
  });

  it("shows the provider's failure in its own words", async () => {
    renderLibrary([mined(1, { translation: null })]);
    api.mining.translateAnswer = "failed";
    const row = await rowOf(1);
    await userEvent.click(within(row).getByTestId("ask-translation"));
    expect((await within(row).findByRole("alert")).textContent).toBe("cannot reach the translation provider");
    expect(within(row).queryByTestId("translation-not-assigned")).toBeNull();
    // The Learner can ask again.
    expect(within(row).getByTestId("ask-translation")).toBeTruthy();
  });
});

describe("Mining Library: mining by hand", () => {
  async function openAdd() {
    await userEvent.click(await screen.findByTestId("mining-add"));
    return await screen.findByTestId("add-sentence-dialog");
  }
  async function typeText(dialog: HTMLElement, text: string) {
    const box = within(dialog).getByLabelText("Sentence");
    await userEvent.click(box);
    await userEvent.paste(text);
  }

  it("turns a typed sentence into clickable words and saves with the picked Target Words and Source", async () => {
    renderLibrary([mined(1)]);
    const dialog = await openAdd();
    expect((within(dialog).getByRole("button", { name: "Add sentence" }) as HTMLButtonElement).disabled).toBe(true);
    await typeText(dialog, "毎日学校に行く。");

    const school = await within(dialog).findByRole("button", { name: "学校" });
    // A word the dictionary does not link is not a button.
    expect(within(dialog).queryByRole("button", { name: "に" })).toBeNull();
    expect(within(dialog).getByText("Pick at least one Target Word to add the sentence.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Add sentence" }) as HTMLButtonElement).disabled).toBe(true);

    await userEvent.click(school);
    await userEvent.click(within(dialog).getByRole("button", { name: "行く" }));
    await userEvent.type(within(dialog).getByLabelText("Source (optional)"), "Some Game");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));

    await waitFor(() => expect(api.mining.saves).toHaveLength(1));
    expect(api.mining.saves[0]).toEqual({
      text: "毎日学校に行く。",
      source: "Some Game",
      targets: [
        { entSeq: 101, spelling: "学校" },
        { entSeq: 102, spelling: "行く" },
      ],
      merge: "false",
      replaceSnapshot: "false",
      snapshot: null,
    });
    await waitFor(() => expect(screen.queryByTestId("add-sentence-dialog")).toBeNull());
    // It is first in the list, and the Source it was given is on offer in the filter.
    const cards = await screen.findAllByTestId(/^mined-card-/);
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText("Source: Some Game")).toBeTruthy();
  });

  it("lets a picked word go again, and the chip takes it back too", async () => {
    renderLibrary([]);
    const dialog = await openAdd();
    await typeText(dialog, "毎日学校に行く。");
    const school = await within(dialog).findByRole("button", { name: "学校" });
    await userEvent.click(school);
    expect(within(dialog).getByRole("button", { name: "学校", pressed: true })).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: "学校", pressed: true }));
    expect(within(dialog).getByText("No Target Words picked yet.")).toBeTruthy();
    await userEvent.click(school);
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove the Target Word 学校" }));
    expect(within(dialog).getByText("No Target Words picked yet.")).toBeTruthy();
  });

  it("reads the new sentence again for its translation, which the server makes in the background", async () => {
    let release!: () => void;
    renderLibrary([], { holdReread: new Promise<void>((resolve) => (release = resolve)) });
    const dialog = await openAdd();
    await typeText(dialog, "毎日学校に行く。");
    await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
    const row = await screen.findByTestId(/^mined-card-/);
    expect(within(row).getByText("No translation yet")).toBeTruthy();
    // The background job finishes; the page finds it on its own, without a reload.
    api.mining.sentences[0]!.translation = "I go to school every day.";
    release();
    expect(await within(row).findByText("I go to school every day.")).toBeTruthy();
    expect(calls("GET", `/mining/sentences/${api.mining.sentences[0]!.id}`).length).toBeGreaterThanOrEqual(1);
  });

  it("shows the existing sentence on a duplicate and merges the new Target Words into it", async () => {
    renderLibrary([mined(1, { text: "毎日学校に行く。", source: "Some Game" })]);
    const dialog = await openAdd();
    await typeText(dialog, "毎日学校に行く。");
    await userEvent.click(await within(dialog).findByRole("button", { name: "行く" }));
    await userEvent.type(within(dialog).getByLabelText("Source (optional)"), "Some Game");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));

    const panel = await within(dialog).findByTestId("duplicate-panel");
    expect(within(panel).getByText("You already have this sentence")).toBeTruthy();
    expect(within(panel).getByText("毎日学校に行く。")).toBeTruthy();
    // No picture on either side: no question about it.
    expect(within(panel).queryByText(/Both have a picture/)).toBeNull();
    expect(api.mining.saves).toHaveLength(1);
    expect(api.mining.sentences).toHaveLength(1);

    await userEvent.click(within(panel).getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(api.mining.saves).toHaveLength(2));
    expect(api.mining.saves[1]).toMatchObject({ merge: "true", replaceSnapshot: "false" });
    await waitFor(() => expect(screen.queryByTestId("add-sentence-dialog")).toBeNull());
    expect(api.mining.sentences).toHaveLength(1);
    expect(api.mining.sentences[0]!.targets.map((t) => t.spelling)).toEqual(["学校", "行く"]);
    expect(await within(await rowOf(1)).findByRole("button", { name: "Show only Mined Sentences with 行く" })).toBeTruthy();
  });

  it("cancels a merge without saving anything", async () => {
    renderLibrary([mined(1, { text: "毎日学校に行く。" })]);
    const dialog = await openAdd();
    await typeText(dialog, "毎日学校に行く。");
    await userEvent.click(await within(dialog).findByRole("button", { name: "行く" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
    const panel = await within(dialog).findByTestId("duplicate-panel");
    await userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByTestId("duplicate-panel")).toBeNull();
    expect(api.mining.saves).toHaveLength(1);
    expect(api.mining.sentences[0]!.targets).toHaveLength(1);
  });

  describe("with a picture", () => {
    let drawnWidths: number[];

    beforeEach(() => {
      drawnWidths = [];
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn(async () => ({ width: 2000, height: 1000, close: () => undefined })),
      );
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
        drawImage: (_b: unknown, _x: number, _y: number, width: number) => drawnWidths.push(width),
      })) as never);
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(((callback: BlobCallback, type?: string) =>
        callback(new Blob(["webp"], { type }))) as never);
    });

    const choose = async (dialog: HTMLElement, name = "scene.png") =>
      userEvent.upload(
        within(dialog).getByLabelText("Picture (optional)"),
        new File(["png"], name, { type: "image/png" }),
      );

    it("shrinks the picture to a WebP Snapshot in the browser and sends it with the sentence", async () => {
      renderLibrary([]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
      await choose(dialog);
      expect((await within(dialog).findByTestId("picture-ready")).textContent).toBe("scene.png is ready (1 KB).");
      expect(drawnWidths).toEqual([1280]);
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(1));
      expect(api.mining.saves[0]!.snapshot).toMatchObject({ type: "image/webp" });
      await waitFor(() => expect(api.mining.sentences[0]!.hasSnapshot).toBe(true));
      expect(await within(await screen.findByTestId(/^mined-card-/)).findByRole("button", { name: "Enlarge the Snapshot" })).toBeTruthy();
    });

    it("lets the Learner take the picture back out", async () => {
      renderLibrary([]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
      await choose(dialog);
      await within(dialog).findByTestId("picture-ready");
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove the picture" }));
      expect(within(dialog).queryByTestId("picture-ready")).toBeNull();
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(1));
      expect(api.mining.saves[0]!.snapshot).toBeNull();
    });

    /** createImageBitmap that waits for the test to release each picture, so conversions can finish in any order. */
    function slowBitmaps() {
      const releases: Array<() => void> = [];
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn(
          () =>
            new Promise((resolve) => {
              releases.push(() => resolve({ width: 2000, height: 1000, close: () => undefined }));
            }),
        ),
      );
      return releases;
    }

    it("does not bring a picture back that was removed while it was still being prepared", async () => {
      const releases = slowBitmaps();
      renderLibrary([]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
      await choose(dialog);
      await waitFor(() => expect(releases).toHaveLength(1));
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove the picture" }));
      await act(async () => releases[0]!());
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(within(dialog).queryByTestId("picture-ready")).toBeNull();
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(1));
      expect(api.mining.saves[0]!.snapshot).toBeNull();
    });

    it("keeps the picture chosen last when an earlier one finishes preparing after it", async () => {
      const releases = slowBitmaps();
      renderLibrary([]);
      const dialog = await openAdd();
      await choose(dialog, "first.png");
      await waitFor(() => expect(releases).toHaveLength(1));
      await choose(dialog, "second.png");
      await waitFor(() => expect(releases).toHaveLength(2));
      await act(async () => releases[1]!());
      expect((await within(dialog).findByTestId("picture-ready")).textContent).toContain("second.png");
      await act(async () => releases[0]!());
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(within(dialog).getByTestId("picture-ready").textContent).toContain("second.png");
    });

    it("refuses a picture it cannot read, with a message, and still lets the sentence be added", async () => {
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn(async () => {
          throw new DOMException("not an image", "InvalidStateError");
        }),
      );
      renderLibrary([]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
      await choose(dialog, "notes.txt");
      expect((await within(dialog).findByRole("alert")).textContent).toBe(
        "This picture could not be read. Try a PNG, JPEG or WebP.",
      );
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(1));
      expect(api.mining.saves[0]!.snapshot).toBeNull();
    });

    it("refuses a picture that stays over 1 MB however it is shrunk", async () => {
      vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(((callback: BlobCallback, type?: string) =>
        callback(new Blob([new Uint8Array((1 << 20) + 1)], { type }))) as never);
      renderLibrary([]);
      const dialog = await openAdd();
      await choose(dialog);
      expect((await within(dialog).findByRole("alert")).textContent).toBe(
        "This picture is still over 1 MB after shrinking it. Try a smaller one.",
      );
    });

    it("asks which picture to keep when both the kept sentence and the new one have one", async () => {
      renderLibrary([mined(1, { text: "毎日学校に行く。", hasSnapshot: true })]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "行く" }));
      await choose(dialog);
      await within(dialog).findByTestId("picture-ready");
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));

      const panel = await within(dialog).findByTestId("duplicate-panel");
      expect(within(panel).getByText("Both have a picture. Which one should the sentence keep?")).toBeTruthy();
      expect((within(panel).getByLabelText("Keep the existing picture") as HTMLInputElement).checked).toBe(true);
      await userEvent.click(within(panel).getByLabelText("Use the new picture"));
      await userEvent.click(within(panel).getByRole("button", { name: "Merge" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(2));
      expect(api.mining.saves[1]).toMatchObject({ merge: "true", replaceSnapshot: "true" });
      expect(api.mining.saves[1]!.snapshot).toMatchObject({ type: "image/webp" });
    });

    it("keeps the existing picture by default when merging", async () => {
      renderLibrary([mined(1, { text: "毎日学校に行く。", hasSnapshot: true })]);
      const dialog = await openAdd();
      await typeText(dialog, "毎日学校に行く。");
      await userEvent.click(await within(dialog).findByRole("button", { name: "行く" }));
      await choose(dialog);
      await within(dialog).findByTestId("picture-ready");
      await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
      const panel = await within(dialog).findByTestId("duplicate-panel");
      await userEvent.click(within(panel).getByRole("button", { name: "Merge" }));
      await waitFor(() => expect(api.mining.saves).toHaveLength(2));
      expect(api.mining.saves[1]).toMatchObject({ merge: "true", replaceSnapshot: "false" });
    });
  });

  it("shows the server's words when a save is refused", async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ entSeq: 2000 + i, spelling: `語${i}` }));
    renderLibrary([mined(1, { text: "毎日学校に行く。", targets: fifty })]);
    const dialog = await openAdd();
    await typeText(dialog, "毎日学校に行く。");
    await userEvent.click(await within(dialog).findByRole("button", { name: "学校" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Add sentence" }));
    // A duplicate first (same text, no Source) ...
    await userEvent.click(await within(dialog).findByRole("button", { name: "Merge" }));
    // ... and the merge would leave it with 51 Target Words.
    expect((await within(dialog).findByRole("alert")).textContent).toBe("a sentence can have at most 50 Target Words");
    expect(within(dialog).queryByTestId("duplicate-panel")).toBeNull();
  });
});

describe("Mining Library: in the app", () => {
  it("is in the main navigation beside the Story Library, titled with the glossary term", async () => {
    api = fakeApi({ mined: [mined(1)] });
    renderAppAt("/stories", { fetchOverride: api.fetch });
    const link = await screen.findByRole("link", { name: "Mining Library" });
    const links = screen.getAllByRole("link").map((l) => l.textContent);
    expect(links.indexOf("Mining Library")).toBe(links.indexOf("Stories") + 1);
    await userEvent.click(link);
    expect(await screen.findByRole("heading", { name: "Mining Library" })).toBeTruthy();
    await waitFor(() => expect(document.title).toBe("Mining Library · Virtual Japan Tutor"));
    expect(link.getAttribute("aria-current")).toBe("page");
    expect(await screen.findByTestId(`mined-card-${mined(1).id}`)).toBeTruthy();
  });
});
