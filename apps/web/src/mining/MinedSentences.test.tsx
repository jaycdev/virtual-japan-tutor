// The Mined Sentences section of the Dictionary Entry (issue #151), driven the
// way a Learner drives it: the real hooks and the real component over a fake
// API (test/fakeApi.ts). The browser's audio element and object URLs are
// stand-ins that record what they were given.
import { createApiClient, type MinedSentence } from "@vjt/api-client";
import { InterfaceLanguageProvider, type InterfaceLanguage, type ReadAloudPlayer } from "@vjt/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeApi, type FakeApi } from "../test/fakeApi.ts";
import { MinedSentences } from "./MinedSentences.tsx";
import { blobSnapshotHost } from "./media.ts";

// Radix dialogs measure through ResizeObserver, which jsdom lacks.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const ENT_SEQ = 990101;

function mined(n: number, over: Partial<MinedSentence> = {}): MinedSentence {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    text: `毎日学校に行く${n}。`,
    source: "",
    targets: [{ entSeq: ENT_SEQ, spelling: "学校" }],
    translation: `I go to school every day ${n}.`,
    hasSnapshot: false,
    hasVoiceClip: false,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

/** A player that records the clips it was given and lets a test end the current one. */
function fakePlayer() {
  let onEnded: (() => void) | null = null;
  const player = {
    loaded: [] as string[],
    playing: false,
    disposed: 0,
    async load(audio: ArrayBuffer) {
      player.loaded.push(new TextDecoder().decode(audio));
    },
    async play() {
      player.playing = true;
    },
    pause() {
      player.playing = false;
    },
    setRate() {},
    onEnded(cb: () => void) {
      onEnded = cb;
    },
    dispose() {
      player.disposed += 1;
    },
    finish() {
      player.playing = false;
      onEnded?.();
    },
  };
  return player satisfies ReadAloudPlayer & Record<string, unknown>;
}

let api: FakeApi;
let urls: string[];
let revoked: string[];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  urls = [];
  revoked = [];
  URL.createObjectURL = (blob: Blob) => {
    const url = `blob:snapshot-${urls.length}`;
    urls.push(`${url}:${blob.type}`);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSection(
  sentences: MinedSentence[],
  opts: { language?: InterfaceLanguage; player?: ReturnType<typeof fakePlayer>; ent?: number } = {},
) {
  api = fakeApi({ mined: sentences });
  const player = opts.player ?? fakePlayer();
  const view = render(
    <MemoryRouter>
      <InterfaceLanguageProvider language={opts.language ?? "en"} setLanguage={() => undefined}>
        <MinedSentences client={api.client} entSeq={opts.ent ?? ENT_SEQ} createPlayer={() => player} snapshotHost={blobSnapshotHost} />
      </InterfaceLanguageProvider>
    </MemoryRouter>,
  );
  return { ...view, player };
}

const section = () => screen.findByTestId("mined-sentences");
const calls = (path: string) => api.calls.filter((c) => c.path === path);

describe("Mined Sentences in the Dictionary Entry", () => {
  it("renders nothing for a word with none, once the answer is in", async () => {
    const { container } = renderSection([]);
    await waitFor(() => expect(calls("/mining/sentences")).toHaveLength(1));
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
    expect(container.textContent).toBe("");
  });

  it("asks for this word's sentences and lists them newest first under a heading", async () => {
    renderSection([mined(2), mined(1)]);
    const el = await section();
    expect(within(el).getByRole("heading", { name: "Mined Sentences" })).toBeTruthy();
    const items = within(el).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("毎日学校に行く2。"),
      expect.stringContaining("毎日学校に行く1。"),
    ]);
    expect(api.calls[0]).toMatchObject({ method: "GET", path: "/mining/sentences", search: `entSeq=${ENT_SEQ}&limit=50` });
  });

  it("links to the Mining Library filtered to this word", async () => {
    renderSection([mined(1)]);
    const link = within(await section()).getByRole("link", { name: "See all in the Mining Library" });
    expect(link.getAttribute("href")).toBe(`/mining?word=${ENT_SEQ}`);
  });

  it("highlights every occurrence of the Target Word's mined spelling", async () => {
    renderSection([
      mined(1, {
        text: "学校の学校らしい学校。",
        targets: [{ entSeq: ENT_SEQ, spelling: "学校" }],
      }),
    ]);
    const el = await section();
    const marks = Array.from(el.querySelectorAll("mark")).map((m) => m.textContent);
    expect(marks).toEqual(["学校", "学校", "学校"]);
    expect(el.querySelector("p[lang=ja]")?.textContent).toBe("学校の学校らしい学校。");
  });

  it("shows the Source when there is one and leaves it out when there is none", async () => {
    renderSection([mined(2, { source: "Persona 5" }), mined(1, { source: "" })]);
    const el = await section();
    const [withSource, without] = within(el).getAllByRole("listitem");
    expect(withSource?.textContent).toContain("Source: Persona 5");
    expect(without?.textContent).not.toContain("Source");
  });

  it("shows a typed Source as typed, never as markup", async () => {
    renderSection([mined(1, { source: "<img src=x onerror=alert(1)> 《ふりがな》" })]);
    const el = await section();
    expect(el.textContent).toContain("Source: <img src=x onerror=alert(1)> 《ふりがな》");
    expect(el.querySelector("img")).toBeNull();
  });

  describe("translation", () => {
    it("is blurred until revealed, and hides again", async () => {
      renderSection([mined(1)]);
      const el = await section();
      const button = within(el).getByRole("button", { name: "Translation" });
      const text = within(button).getByText("I go to school every day 1.");
      expect(text.className).toContain("blur-xs");
      expect(within(el).getByText(/Translation hidden/)).toBeTruthy();
      expect(button.getAttribute("aria-describedby")).toBeTruthy();

      fireEvent.click(button);
      expect(text.className).not.toContain("blur-xs");
      expect(within(el).queryByText(/Translation hidden/)).toBeNull();

      fireEvent.click(button);
      expect(text.className).toContain("blur-xs");
    });

    it("reveals one sentence at a time, and saves and reports nothing", async () => {
      renderSection([mined(2), mined(1)]);
      const el = await section();
      const [first, second] = within(el).getAllByRole("button", { name: "Translation" });
      fireEvent.click(first as HTMLElement);
      expect(first?.querySelector("span")?.className).not.toContain("blur-xs");
      expect(second?.querySelector("span")?.className).toContain("blur-xs");
      expect(api.calls.filter((c) => c.method !== "GET")).toEqual([]);
    });

    it("says there is none yet while the server has not made one, with nothing to reveal", async () => {
      renderSection([mined(1, { translation: null })]);
      const el = await section();
      expect(within(el).getByText("No translation yet")).toBeTruthy();
      expect(within(el).queryByRole("button", { name: "Translation" })).toBeNull();
    });
  });

  describe("show more", () => {
    it("shows a few and reveals the rest on request", async () => {
      renderSection(Array.from({ length: 10 }, (_, i) => mined(10 - i)));
      const el = await section();
      expect(within(el).getAllByRole("listitem")).toHaveLength(3);
      fireEvent.click(within(el).getByRole("button", { name: "Show more (7)" }));
      expect(within(el).getAllByRole("listitem")).toHaveLength(8);
      fireEvent.click(within(el).getByRole("button", { name: "Show more (2)" }));
      expect(within(el).getAllByRole("listitem")).toHaveLength(10);
      expect(within(el).queryByRole("button", { name: /Show more/ })).toBeNull();
      expect(calls("/mining/sentences")).toHaveLength(1);
    });

    it("has no button when there are only a few", async () => {
      renderSection([mined(3), mined(2), mined(1)]);
      const el = await section();
      expect(within(el).queryByRole("button", { name: /Show more/ })).toBeNull();
    });
  });

  describe("Snapshot", () => {
    it("is fetched with the client, shown as a thumbnail and opens larger on click", async () => {
      const sentence = mined(1, { hasSnapshot: true });
      renderSection([sentence]);
      const el = await section();
      const thumb = await within(el).findByRole("button", { name: "Enlarge the Snapshot" });
      expect(calls(`/mining/sentences/${sentence.id}/snapshot`)).toHaveLength(1);
      expect(urls).toEqual(["blob:snapshot-0:image/webp"]);
      const img = within(thumb).getByRole("img");
      expect(img.getAttribute("src")).toBe("blob:snapshot-0");

      fireEvent.click(thumb);
      const large = await screen.findByRole("dialog");
      expect(within(large).getByRole("img").getAttribute("src")).toBe("blob:snapshot-0");
      fireEvent.keyDown(large, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // Closing the large view does not give the Snapshot back; leaving the entry does.
      expect(revoked).toEqual([]);
    });

    it("is not requested for a sentence that has none, nor for one that is not shown", async () => {
      const shown = [mined(4), mined(3), mined(2)];
      const hidden = mined(1, { hasSnapshot: true });
      renderSection([...shown, hidden]);
      await section();
      expect(api.calls.filter((c) => c.path.endsWith("/snapshot"))).toEqual([]);
    });

    it("is given back when the Dictionary Entry closes", async () => {
      renderSection([mined(1, { hasSnapshot: true })]);
      await screen.findByRole("button", { name: "Enlarge the Snapshot" });
      cleanup();
      expect(revoked).toEqual(["blob:snapshot-0"]);
    });

    it("says it could not be loaded, with a Retry", async () => {
      api = fakeApi({ mined: [mined(1, { hasSnapshot: true })] });
      const original = api.fetch;
      let fail = true;
      const failing = vi.fn(async (req: Request) =>
        fail && req.url.endsWith("/snapshot") ? Response.json({ message: "no picture" }, { status: 404 }) : original(req),
      );
      const client = createApiClient({ baseUrl: "http://api.test", fetch: failing });
      render(
        <MemoryRouter>
          <InterfaceLanguageProvider language="en" setLanguage={() => undefined}>
            <MinedSentences client={client} entSeq={ENT_SEQ} createPlayer={fakePlayer} snapshotHost={blobSnapshotHost} />
          </InterfaceLanguageProvider>
        </MemoryRouter>,
      );
      const alert = await screen.findByText("The Snapshot could not be loaded");
      fail = false;
      fireEvent.click(within(alert.closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("button", { name: "Enlarge the Snapshot" })).toBeTruthy();
    });
  });

  describe("Voice Clip", () => {
    it("has a play button only for a sentence that has a Voice Clip, and fetches nothing until pressed", async () => {
      const withClip = mined(2, { hasVoiceClip: true });
      renderSection([withClip, mined(1)]);
      const el = await section();
      expect(within(el).getAllByRole("button", { name: "Play the Voice Clip" })).toHaveLength(1);
      expect(api.calls.filter((c) => c.path.endsWith("/voice-clip"))).toEqual([]);
    });

    it("plays the clip on press and stops it on a second press", async () => {
      const sentence = mined(1, { hasVoiceClip: true });
      const { player } = renderSection([sentence]);
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      const stop = await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      expect(player.loaded).toEqual([`voice-clip:${sentence.id}`]);
      expect(player.playing).toBe(true);
      expect(calls(`/mining/sentences/${sentence.id}/voice-clip`)).toHaveLength(1);

      fireEvent.click(stop);
      expect(player.playing).toBe(false);
      expect(within(el).getByRole("button", { name: "Play the Voice Clip" })).toBeTruthy();
    });

    it("goes back to Play when the clip ends, and plays again without fetching it again", async () => {
      const sentence = mined(1, { hasVoiceClip: true });
      const { player } = renderSection([sentence]);
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      act(() => player.finish());
      fireEvent.click(await within(el).findByRole("button", { name: "Play the Voice Clip" }));
      await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      expect(player.loaded).toHaveLength(2);
      expect(calls(`/mining/sentences/${sentence.id}/voice-clip`)).toHaveLength(1);
    });

    it("plays one clip at a time", async () => {
      const a = mined(2, { hasVoiceClip: true });
      const b = mined(1, { hasVoiceClip: true });
      const { player } = renderSection([a, b]);
      const el = await section();
      const [playA, playB] = within(el).getAllByRole("button", { name: "Play the Voice Clip" });
      fireEvent.click(playA as HTMLElement);
      await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      fireEvent.click(playB as HTMLElement);
      await waitFor(() => expect(player.loaded).toEqual([`voice-clip:${a.id}`, `voice-clip:${b.id}`]));
      await waitFor(() => expect(within(el).getAllByRole("button", { name: "Stop the Voice Clip" })).toHaveLength(1));
      const items = within(el).getAllByRole("listitem");
      expect(within(items[1] as HTMLElement).getByRole("button", { name: "Stop the Voice Clip" })).toBeTruthy();
      expect(within(items[0] as HTMLElement).getByRole("button", { name: "Play the Voice Clip" })).toBeTruthy();
    });

    it("says so when the clip cannot be played", async () => {
      const sentence = mined(1, { hasVoiceClip: true });
      const player = fakePlayer();
      player.load = async () => {
        throw new Error("unsupported");
      };
      renderSection([sentence], { player });
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      expect((await within(el).findByRole("alert")).textContent).toBe("The Voice Clip could not be played");
    });

    it("stops and releases the player when the Dictionary Entry closes", async () => {
      const { player } = renderSection([mined(1, { hasVoiceClip: true })]);
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      cleanup();
      expect(player.disposed).toBe(1);
    });
  });

  describe("loading and failure", () => {
    it("shows a skeleton while the sentences load", () => {
      renderSection([mined(1)]);
      expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    });

    it("says it could not load, with a Retry that asks again", async () => {
      api = fakeApi({ mined: [mined(1)] });
      const original = api.fetch;
      let up = false;
      const client = createApiClient({
        baseUrl: "http://api.test",
        fetch: async (req) =>
          !up && new URL(req.url).pathname === "/mining/sentences"
            ? Response.json({ code: "internal", message: "mining down" }, { status: 500 })
            : original(req),
      });
      render(
        <MemoryRouter>
          <InterfaceLanguageProvider language="en" setLanguage={() => undefined}>
            <MinedSentences client={client} entSeq={ENT_SEQ} createPlayer={fakePlayer} />
          </InterfaceLanguageProvider>
        </MemoryRouter>,
      );
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Could not load the Mined Sentences — mining down");
      up = true;
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      expect(await screen.findByTestId("mined-sentences")).toBeTruthy();
    });
  });

  describe("Interface Language", () => {
    it("uses the glossary's Japanese terms", async () => {
      renderSection([mined(1, { source: "ペルソナ5", hasSnapshot: true, hasVoiceClip: true })], { language: "ja" });
      const el = await section();
      expect(within(el).getByRole("heading").textContent).toBe("採集した文");
      expect(el.textContent).toContain("出典：ペルソナ5");
      expect(within(el).getByRole("button", { name: "音声を再生する" })).toBeTruthy();
      expect(await within(el).findByRole("button", { name: "スクリーンショットを拡大する" })).toBeTruthy();
    });

    it("adds furigana to the heading in the furigana mode", async () => {
      renderSection([mined(1)], { language: "ja-furigana" });
      const el = await section();
      expect(Array.from(el.querySelectorAll("rt")).map((rt) => rt.textContent)).toEqual(
        expect.arrayContaining(["さいしゅう", "ぶん"]),
      );
    });
  });
});
