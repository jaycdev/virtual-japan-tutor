// AI Providers (ported from apps/mobile AiProvidersSettings.test.tsx): add and
// edit providers, keys staying write-only, testing one, assigning the two AI
// tasks, and the server's 409 when a provider is still in use.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderAppAt } from "../../test/renderApp.tsx";
import { fakeSettingsApi, freshState, type FakeProvider, type FakeState } from "../../test/fakeSettingsApi.ts";

const LLAMA: FakeProvider = {
  id: "p-1",
  name: "llama3",
  baseUrl: "http://localhost:11434",
  model: "llama3",
  hasApiKey: false,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
};

function renderAi(overrides: Partial<FakeState> = {}) {
  const state = freshState(overrides);
  renderAppAt("/settings/ai", { api: fakeSettingsApi(state) });
  return state;
}

async function emptyMessage() {
  return screen.findByText("No providers yet. Add an OpenAI-compatible endpoint below.");
}

describe("Settings › AI Providers", () => {
  it("adds a provider without a key, and says so in its summary", async () => {
    const state = renderAi();
    await emptyMessage();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "llama3" } });
    fireEvent.change(screen.getByLabelText("Base URL"), { target: { value: "http://localhost:11434" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "llama3" } });
    fireEvent.click(screen.getByRole("button", { name: "Add provider" }));

    await waitFor(() => {
      const post = state.writes.find((w) => w.method === "POST" && w.path === "/ai-providers");
      expect(post?.body).toEqual({ name: "llama3", baseUrl: "http://localhost:11434", model: "llama3" });
    });
    expect(await screen.findByText("Provider added.")).toBeTruthy();
    expect(await screen.findByText("llama3 at http://localhost:11434 · No key")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit llama3" })).toBeTruthy();
  });

  it("assigns a task, shows it in the summary, and the delete then fails with the server's reason", async () => {
    const state = renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Edit llama3" });
    expect(screen.getByText("Story generation")).toBeTruthy();
    expect(screen.getByText("Grammar content")).toBeTruthy();

    // The Story generation row's own llama3 chip: the first of the two.
    const storyChip = screen.getAllByRole("button", { name: "llama3" })[0];
    if (!storyChip) throw new Error("Expected a llama3 chip on the Story generation row.");
    fireEvent.click(storyChip);
    await waitFor(() => {
      const put = state.writes.find((w) => w.method === "PUT" && w.path === "/ai-tasks/story");
      expect(put?.body).toEqual({ providerId: "p-1" });
    });
    expect(await screen.findByText("llama3 at http://localhost:11434 · No key · used for Story generation")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete llama3" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("That provider is used for a task. Choose another provider first.");
    expect(screen.getByRole("button", { name: "Edit llama3" })).toBeTruthy();
  });

  it("deletes an unused provider after a confirmation", async () => {
    const state = renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Delete llama3" });
    fireEvent.click(screen.getByRole("button", { name: "Delete llama3" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => {
      expect(state.writes.some((w) => w.method === "DELETE" && w.path === "/ai-providers/p-1")).toBe(true);
    });
    expect(await emptyMessage()).toBeTruthy();
    expect(await screen.findByText("Provider deleted.")).toBeTruthy();
  });

  it("a saved key shows only as set; removing it sends apiKey null, never the key itself", async () => {
    const state = renderAi({ providers: [{ ...LLAMA, hasApiKey: true }] });
    await screen.findByRole("button", { name: "Edit llama3" });
    fireEvent.click(screen.getByRole("button", { name: "Edit llama3" }));

    expect(await screen.findByText("Edit llama3", { selector: "h2" })).toBeTruthy();
    expect(screen.getByText("API key set")).toBeTruthy();
    expect(screen.queryByLabelText("New API key")).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Remove the saved key" }));
    expect(await screen.findByText("The saved key will be removed when you save.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const patch = state.writes.find((w) => w.method === "PATCH" && w.path === "/ai-providers/p-1");
      expect(patch?.body).toEqual({ name: "llama3", baseUrl: "http://localhost:11434", model: "llama3", apiKey: null });
    });
    expect(await screen.findByText("Provider saved.")).toBeTruthy();
  });

  it("edits without a key field, keeping the stored key", async () => {
    // Ported from apps/mobile AiProvidersSettings.test.tsx: the key field is
    // write-only, so an edit that never touches it must not mention apiKey.
    const state = renderAi({ providers: [{ ...LLAMA, hasApiKey: true }] });
    await screen.findByRole("button", { name: "Edit llama3" });
    fireEvent.click(screen.getByRole("button", { name: "Edit llama3" }));

    expect(await screen.findByText("API key set")).toBeTruthy();
    expect(screen.queryByLabelText("New API key")).toBeNull();
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "llama3:latest" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const patch = state.writes.find((w) => w.method === "PATCH" && w.path === "/ai-providers/p-1");
      expect(patch?.body).toEqual({ name: "llama3", baseUrl: "http://localhost:11434", model: "llama3:latest" });
    });
    const patchBody = JSON.stringify(state.writes.find((w) => w.method === "PATCH")?.body ?? "");
    expect(patchBody).not.toContain("apiKey");
    expect(await screen.findByText("llama3:latest at http://localhost:11434 · Key saved")).toBeTruthy();
  });

  it("tests a connection and shows the answer with its latency", async () => {
    renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Test connection to llama3" });
    fireEvent.click(screen.getByRole("button", { name: "Test connection to llama3" }));

    expect(await screen.findByText("Connected (120 ms)")).toBeTruthy();
  });

  it("None unassigns a task", async () => {
    const state = renderAi({
      providers: [LLAMA],
      tasks: [
        { task: "story", providerId: "p-1" },
        { task: "grammar_content", providerId: null },
      ],
    });
    await screen.findByRole("button", { name: "Edit llama3" });
    const label = await screen.findByText("Story generation");
    const row = label.parentElement as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "None" }));
    await waitFor(() => {
      expect(state.writes.some((w) => w.method === "DELETE" && w.path === "/ai-tasks/story")).toBe(true);
    });
    expect(await screen.findByText("llama3 at http://localhost:11434 · No key")).toBeTruthy();
  });

  it("lists Read Aloud speech among the tasks, with a hint while it has no provider", async () => {
    const state = renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Edit llama3" });
    const label = await screen.findByText("Read Aloud speech");
    const row = label.parentElement as HTMLElement;
    expect(within(row).getByText(/Assign a provider to Read Aloud speech/)).toBeTruthy();

    fireEvent.click(within(row).getByRole("button", { name: "llama3" }));
    await waitFor(() => {
      expect(state.writes.some((w) => w.method === "PUT" && w.path === "/ai-tasks/speech")).toBe(true);
    });
    expect(await screen.findByText("llama3 at http://localhost:11434 · No key · used for Read Aloud speech")).toBeTruthy();
    expect(within(row).queryByText(/Assign a provider to Read Aloud speech/)).toBeNull();
  });

  it("tests speech separately from the connection, and shows the answer with its latency", async () => {
    const state = renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Test speech with llama3" });
    fireEvent.click(screen.getByRole("button", { name: "Test speech with llama3" }));

    expect(await screen.findByText("Spoke a sample sentence (640 ms)")).toBeTruthy();
    expect(state.writes.some((w) => w.method === "POST" && w.path === "/ai-providers/p-1/test-speech")).toBe(true);
    expect(state.writes.some((w) => w.path === "/ai-providers/p-1/test")).toBe(false);
  });

  it("lists text reading (OCR) as a task, says it needs a model that accepts images, and assigns it", async () => {
    const state = renderAi({ providers: [LLAMA] });
    await screen.findByRole("button", { name: "Edit llama3" });
    const label = await screen.findByText("Text reading (OCR)");
    const row = label.parentElement as HTMLElement;
    expect(within(row).getByText(/needs a model that accepts images, such as a GPT-4o-class model or Qwen2\.5-VL/)).toBeTruthy();

    fireEvent.click(within(row).getByRole("button", { name: "llama3" }));
    await waitFor(() => {
      const put = state.writes.find((w) => w.method === "PUT" && w.path === "/ai-tasks/ocr");
      expect(put?.body).toEqual({ providerId: "p-1" });
    });
    expect(await screen.findByText("llama3 at http://localhost:11434 · No key · used for Text reading (OCR)")).toBeTruthy();
    // The note is about the model, so it stays once a provider is chosen.
    expect(within(row).getByText(/accepts images/)).toBeTruthy();
    // Only the Read Aloud task has its own test; OCR has none rather than a pretend one.
    expect(screen.queryByRole("button", { name: /Test (OCR|text reading)/i })).toBeNull();
  });

  it("can take the OCR assignment away again", async () => {
    const state = renderAi({ providers: [LLAMA], tasks: [{ task: "ocr", providerId: "p-1" }] });
    const label = await screen.findByText("Text reading (OCR)");
    const row = label.parentElement as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "None" }));
    await waitFor(() => {
      expect(state.writes.some((w) => w.method === "DELETE" && w.path === "/ai-tasks/ocr")).toBe(true);
    });
  });
});
