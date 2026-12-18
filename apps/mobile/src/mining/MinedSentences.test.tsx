// The Mined Sentences section of the Dictionary Entry window on Android (issue
// 151), driven the way a Learner drives it: the real hooks and the real
// component over a fake API. expo-file-system and expo-audio are the test
// host's stand-ins; the Voice Clip player is injected, and what the Android
// player does with an Ogg file is pinned in reader/audioPlayer.test.ts.
import type { MinedSentence } from "@vjt/api-client";
import { InterfaceLanguageProvider, type InterfaceLanguage, type ReadAloudPlayer } from "@vjt/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { File } from "expo-file-system";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fakeMiningApi, mined, type FakeMiningApi } from "../test/fakeMiningApi.ts";
import { MinedSentences } from "./MinedSentences.tsx";

afterEach(cleanup);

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

let api: FakeMiningApi;

function renderSection(
  sentences: MinedSentence[],
  opts: { language?: InterfaceLanguage; player?: ReturnType<typeof fakePlayer> } = {},
) {
  api = fakeMiningApi(sentences);
  const player = opts.player ?? fakePlayer();
  const view = render(
    <InterfaceLanguageProvider language={opts.language ?? "en"} setLanguage={() => undefined}>
      <MinedSentences client={api.client} entSeq={990101} createPlayer={() => player} />
    </InterfaceLanguageProvider>,
  );
  return { ...view, player };
}

const section = () => screen.findByTestId("mined-sentences");
const calls = (path: string) => api.requests.filter((r) => r.path === path);
const cards = (el: HTMLElement) => within(el).getAllByTestId(/^mined-sentence-/);

describe("Mined Sentences in the Dictionary Entry window", () => {
  it("renders nothing for a word with none, once the answer is in", async () => {
    const { container } = renderSection([]);
    await waitFor(() => expect(calls("/mining/sentences")).toHaveLength(1));
    await waitFor(() => expect(container.textContent).toBe(""));
  });

  it("asks for this word's sentences and lists them newest first under a heading", async () => {
    renderSection([mined(2), mined(1)]);
    const el = await section();
    expect(within(el).getByText("Mined Sentences")).toBeTruthy();
    expect(cards(el).map((c) => within(c).getByTestId("mined-text").textContent)).toEqual([
      "毎日学校に行く2。",
      "毎日学校に行く1。",
    ]);
    expect(api.requests[0]).toEqual({ method: "GET", path: "/mining/sentences", search: "entSeq=990101&limit=50" });
  });

  it("highlights every occurrence of the Target Word's mined spelling", async () => {
    renderSection([mined(1, { text: "学校の学校らしい学校。" })]);
    const el = await section();
    expect(within(el).getAllByTestId("mined-target").map((t) => t.textContent)).toEqual(["学校", "学校", "学校"]);
    expect(within(el).getByTestId("mined-text").textContent).toBe("学校の学校らしい学校。");
  });

  it("shows the Source when there is one and leaves it out when there is none", async () => {
    renderSection([mined(2, { source: "Yakuza 0" }), mined(1, { source: "" })]);
    const el = await section();
    const [withSource, without] = cards(el);
    expect(withSource?.textContent).toContain("Source: Yakuza 0");
    expect(without?.textContent).not.toContain("Source");
  });

  describe("translation", () => {
    it("is hidden until tapped, and hides again", async () => {
      const sentence = mined(1);
      renderSection([sentence]);
      const el = await section();
      const row = within(el).getByTestId(`mined-translation-${sentence.id}`);
      expect(row.getAttribute("style")).toContain("opacity: 0");
      expect(within(el).getByText("Translation hidden — tap to show")).toBeTruthy();

      fireEvent.click(row);
      expect(row.getAttribute("style")).not.toContain("opacity: 0");
      expect(within(el).queryByText("Translation hidden — tap to show")).toBeNull();

      fireEvent.click(row);
      expect(row.getAttribute("style")).toContain("opacity: 0");
    });

    it("reveals one sentence at a time, and saves and reports nothing", async () => {
      const [a, b] = [mined(2), mined(1)];
      renderSection([a as MinedSentence, b as MinedSentence]);
      const el = await section();
      fireEvent.click(within(el).getByTestId(`mined-translation-${a?.id}`));
      expect(within(el).getByTestId(`mined-translation-${a?.id}`).getAttribute("style")).not.toContain("opacity: 0");
      expect(within(el).getByTestId(`mined-translation-${b?.id}`).getAttribute("style")).toContain("opacity: 0");
      expect(api.requests.filter((r) => r.method !== "GET")).toEqual([]);
    });

    it("says there is none yet while the server has not made one, with nothing to reveal", async () => {
      const sentence = mined(1, { translation: null });
      renderSection([sentence]);
      const el = await section();
      expect(within(el).getByText("No translation yet")).toBeTruthy();
      expect(within(el).queryByTestId(`mined-translation-${sentence.id}`)).toBeNull();
    });
  });

  describe("show more", () => {
    it("shows a few and reveals the rest on request", async () => {
      renderSection(Array.from({ length: 10 }, (_, i) => mined(10 - i)));
      const el = await section();
      expect(cards(el)).toHaveLength(3);
      fireEvent.click(within(el).getByRole("button", { name: "Show more (7)" }));
      expect(cards(el)).toHaveLength(8);
      fireEvent.click(within(el).getByRole("button", { name: "Show more (2)" }));
      expect(cards(el)).toHaveLength(10);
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
    it("is fetched with the client, kept in a cache file, shown as a thumbnail and opens larger on a tap", async () => {
      const sentence = mined(1, { hasSnapshot: true });
      renderSection([sentence]);
      const el = await section();
      const thumb = await within(el).findByRole("button", { name: "Enlarge the Snapshot" });
      expect(calls(`/mining/sentences/${sentence.id}/snapshot`)).toHaveLength(1);
      expect(within(thumb).getByTestId("mined-snapshot")).toBeTruthy();

      expect(screen.queryByTestId("mined-snapshot-large")).toBeNull();
      fireEvent.click(thumb);
      const large = await screen.findByTestId("mined-snapshot-large");
      fireEvent.click(large);
      await waitFor(() => expect(screen.queryByTestId("mined-snapshot-large")).toBeNull());
    });

    it("is not requested for a sentence that has none, nor for one that is not shown", async () => {
      renderSection([mined(4), mined(3), mined(2), mined(1, { hasSnapshot: true })]);
      await section();
      expect(api.requests.filter((r) => r.path.endsWith("/snapshot"))).toEqual([]);
    });

    it("deletes its cache file when the window closes", async () => {
      const writes: string[] = [];
      const original = File.prototype.create;
      const spy = vi.spyOn(File.prototype, "create").mockImplementation(function (this: File, ...args) {
        writes.push(this.uri);
        return original.apply(this, args as Parameters<typeof original>);
      });
      renderSection([mined(1, { hasSnapshot: true })]);
      await screen.findByRole("button", { name: "Enlarge the Snapshot" });
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatch(/mined-snapshot-.*\.webp$/);
      expect(new File(writes[0] as string).exists).toBe(true);
      cleanup();
      expect(new File(writes[0] as string).exists).toBe(false);
      spy.mockRestore();
    });

    it("says it could not be loaded, with a Retry", async () => {
      api = fakeMiningApi([mined(1, { hasSnapshot: true })]);
      api.failNext("/snapshot", Response.json({ code: "not_found", message: "no picture" }, { status: 404 }));
      render(
        <InterfaceLanguageProvider language="en" setLanguage={() => undefined}>
          <MinedSentences client={api.client} entSeq={990101} createPlayer={fakePlayer} />
        </InterfaceLanguageProvider>,
      );
      const alert = await screen.findByText("The Snapshot could not be loaded");
      fireEvent.click(within(alert.parentElement?.parentElement as HTMLElement).getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("button", { name: "Enlarge the Snapshot" })).toBeTruthy();
    });
  });

  describe("Voice Clip", () => {
    it("has a play button only for a sentence that has a Voice Clip, and fetches nothing until pressed", async () => {
      renderSection([mined(2, { hasVoiceClip: true }), mined(1)]);
      const el = await section();
      expect(within(el).getAllByRole("button", { name: "Play the Voice Clip" })).toHaveLength(1);
      expect(api.requests.filter((r) => r.path.endsWith("/voice-clip"))).toEqual([]);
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
      const [first, second] = cards(el);
      expect(within(second as HTMLElement).getByRole("button", { name: "Stop the Voice Clip" })).toBeTruthy();
      expect(within(first as HTMLElement).getByRole("button", { name: "Play the Voice Clip" })).toBeTruthy();
    });

    it("says so when the clip cannot be played", async () => {
      const player = fakePlayer();
      player.load = async () => {
        throw new Error("unsupported");
      };
      renderSection([mined(1, { hasVoiceClip: true })], { player });
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      expect((await within(el).findByRole("alert")).textContent).toBe("The Voice Clip could not be played");
    });

    it("stops and releases the player when the window closes", async () => {
      const { player } = renderSection([mined(1, { hasVoiceClip: true })]);
      const el = await section();
      fireEvent.click(within(el).getByRole("button", { name: "Play the Voice Clip" }));
      await within(el).findByRole("button", { name: "Stop the Voice Clip" });
      cleanup();
      expect(player.disposed).toBe(1);
    });
  });

  describe("loading and failure", () => {
    it("says it could not load, with a Retry that asks again", async () => {
      api = fakeMiningApi([mined(1)]);
      api.failNext("/mining/sentences", Response.json({ code: "internal", message: "mining down" }, { status: 500 }));
      render(
        <InterfaceLanguageProvider language="en" setLanguage={() => undefined}>
          <MinedSentences client={api.client} entSeq={990101} createPlayer={fakePlayer} />
        </InterfaceLanguageProvider>,
      );
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Could not load the Mined Sentences — mining down");
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      expect(await screen.findByTestId("mined-sentences")).toBeTruthy();
    });
  });

  describe("Interface Language", () => {
    it("uses the glossary's Japanese terms", async () => {
      renderSection([mined(1, { source: "龍が如く", hasSnapshot: true, hasVoiceClip: true })], { language: "ja" });
      const el = await section();
      expect(within(el).getByText("採集した文")).toBeTruthy();
      expect(el.textContent).toContain("出典：龍が如く");
      expect(within(el).getByRole("button", { name: "音声を再生する" })).toBeTruthy();
      expect(await within(el).findByRole("button", { name: "スクリーンショットを拡大する" })).toBeTruthy();
    });
  });
});
