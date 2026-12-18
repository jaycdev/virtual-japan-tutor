import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { App } from "../app/App.tsx";
import { fakeBridge } from "../test/fakeRust.ts";

function renderOverlay() {
  const fake = fakeBridge((call) => (call.command === "get_settings" ? SETTINGS : undefined));
  render(<App view="overlay" bridge={fake.bridge} />);
  return fake;
}

const SETTINGS = {
  settings: {
    serverUrl: "",
    interfaceLanguage: "en",
    hotkeys: { selectBox: "Ctrl+Alt+S", repeatBox: "Ctrl+Alt+D" },
    audioDevice: "",
    rememberedSources: {},
    marumoriStudyList: { enabled: false, listKey: "" },
  },
  hasToken: false,
  hotkeyStatus: { selectBox: null, repeatBox: null },
};

function point(x: number, y: number, extra: Record<string, number> = {}) {
  return { clientX: x, clientY: y, pointerId: 1, button: 0, ...extra };
}

function commands(fake: ReturnType<typeof renderOverlay>, name: string) {
  return fake.invoke.calls.filter((call) => call.command === name);
}

describe("the overlay", () => {
  it("tells the tray its words in the saved language as soon as the Scanner starts", async () => {
    const fake = fakeBridge((call) =>
      call.command === "get_settings"
        ? { ...SETTINGS, settings: { ...SETTINGS.settings, interfaceLanguage: "ja" } }
        : undefined,
    );
    render(<App view="overlay" bridge={fake.bridge} />);
    await waitFor(() => expect(commands(fake, "set_tray_labels").map((c) => c.args)).toContainEqual({
      labels: expect.objectContaining({ settings: "設定…", quit: "終了" }),
    }));
  });

  it("tells the Learner what to do", async () => {
    renderOverlay();
    expect(await screen.findByText("Drag a box around the sentence. Esc cancels.")).toBeInTheDocument();
  });

  it("reports the box that was dragged, in CSS pixels, with the size it was dragged in", async () => {
    const fake = renderOverlay();
    const surface = screen.getByTestId("overlay");
    fireEvent.pointerDown(surface, point(100, 100));
    fireEvent.pointerMove(surface, point(250, 150));
    expect(screen.getByTestId("overlay-box")).toBeInTheDocument();
    fireEvent.pointerUp(surface, point(300, 180));
    await waitFor(() => expect(commands(fake, "overlay_commit")).toHaveLength(1));
    expect(commands(fake, "overlay_commit")[0]!.args).toEqual({
      cssBox: { x: 100, y: 100, width: 200, height: 80 },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    expect(screen.queryByTestId("overlay-box")).toBeNull();
  });

  it("takes a box dragged up and to the left", async () => {
    const fake = renderOverlay();
    const surface = screen.getByTestId("overlay");
    fireEvent.pointerDown(surface, point(300, 180));
    fireEvent.pointerUp(surface, point(100, 100));
    await waitFor(() => expect(commands(fake, "overlay_commit")).toHaveLength(1));
    expect(commands(fake, "overlay_commit")[0]!.args).toMatchObject({ cssBox: { x: 100, y: 100, width: 200, height: 80 } });
  });

  it("ignores a click that drew nothing and stays up", async () => {
    const fake = renderOverlay();
    const surface = screen.getByTestId("overlay");
    fireEvent.pointerDown(surface, point(100, 100));
    fireEvent.pointerUp(surface, point(101, 101));
    expect(commands(fake, "overlay_commit")).toHaveLength(0);
    expect(commands(fake, "overlay_cancel")).toHaveLength(0);
    expect(screen.getByText("Drag a box around the sentence. Esc cancels.")).toBeInTheDocument();
  });

  it("cancels on Esc", async () => {
    const fake = renderOverlay();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(commands(fake, "overlay_cancel")).toHaveLength(1));
    expect(commands(fake, "overlay_commit")).toHaveLength(0);
  });

  it("cancels on a right click", async () => {
    const fake = renderOverlay();
    fireEvent.contextMenu(screen.getByTestId("overlay"));
    await waitFor(() => expect(commands(fake, "overlay_cancel")).toHaveLength(1));
  });

  it("does not start a box with another button", () => {
    const fake = renderOverlay();
    const surface = screen.getByTestId("overlay");
    fireEvent.pointerDown(surface, point(100, 100, { button: 2 }));
    expect(screen.queryByTestId("overlay-box")).toBeNull();
    expect(commands(fake, "overlay_commit")).toHaveLength(0);
  });

  it("starts clean each time it is shown", async () => {
    const fake = renderOverlay();
    const surface = screen.getByTestId("overlay");
    fireEvent.pointerDown(surface, point(100, 100));
    fireEvent.pointerMove(surface, point(200, 200));
    expect(screen.getByTestId("overlay-box")).toBeInTheDocument();
    await waitFor(() => expect(fake.events.listenerCount("overlay-open")).toBe(1));
    fake.events.emit("overlay-open", null);
    await waitFor(() => expect(screen.queryByTestId("overlay-box")).toBeNull());
  });
});
