// Reading (ported from apps/mobile ReadingSettingsSection.test.tsx): the two
// controls and what they send. The section is mounted through the real route so
// the labels, the switch role and the announced save all travel with it.
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { renderAppAt } from "../../test/renderApp.tsx";
import { fakeSettingsApi, freshState, type FakeState } from "../../test/fakeSettingsApi.ts";

function renderReading(overrides: Partial<FakeState> = {}) {
  const state = freshState(overrides);
  renderAppAt("/settings/reading", { api: fakeSettingsApi(state) });
  return state;
}

describe("Settings › Reading", () => {
  it("prefills the stored settings", async () => {
    renderReading({ reading: { blurTranslation: true, lookupHoldMs: 350, speechVoice: "alloy" } });
    const blur = await screen.findByRole("switch", { name: "Blur the translation behind Weak Signals" });
    expect((blur as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Read Aloud voice") as HTMLInputElement).value).toBe("alloy");
  });

  it("saves the blur switch on its own, and announces it", async () => {
    const state = renderReading({ reading: { blurTranslation: true, lookupHoldMs: 800, speechVoice: "alloy" } });
    const blur = await screen.findByRole("switch", { name: "Blur the translation behind Weak Signals" });
    await userEvent.click(blur);

    await waitFor(() => {
      const put = state.writes.find((w) => w.path === "/reading-settings");
      expect(put?.method).toBe("PUT");
      expect(put?.body).toEqual({ blurTranslation: false });
    });
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("shows the server's message when the save fails", async () => {
    const state = renderReading();
    state.failNext["PUT /reading-settings"] = "The database is read-only.";
    await screen.findByRole("switch", { name: "Blur the translation behind Weak Signals" });
    await userEvent.click(screen.getByRole("switch", { name: "Blur the translation behind Weak Signals" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The database is read-only.");
  });

  it("prefills the Read Aloud voice and saves a new one without touching the other settings", async () => {
    const state = renderReading({ reading: { blurTranslation: false, lookupHoldMs: 800, speechVoice: "alloy" } });
    const field = (await screen.findByLabelText("Read Aloud voice")) as HTMLInputElement;
    expect(field.value).toBe("alloy");
    expect(screen.getByRole("button", { name: "Save voice" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(field, { target: { value: " jf_alpha " } });
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }));

    await waitFor(() => {
      const put = state.writes.find((w) => w.path === "/reading-settings");
      // Only the blur preference (required) and the voice: the hold older apps use stays as stored.
      expect(put?.body).toEqual({ blurTranslation: false, speechVoice: "jf_alpha" });
    });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(state.reading.speechVoice).toBe("jf_alpha");
    expect(state.reading.lookupHoldMs).toBe(800);
  });

  it("will not save an empty voice", async () => {
    const state = renderReading();
    const field = await screen.findByLabelText("Read Aloud voice");
    fireEvent.change(field, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Save voice" }).hasAttribute("disabled")).toBe(true);
    expect(state.writes.find((w) => w.path === "/reading-settings")).toBeUndefined();
  });
});
