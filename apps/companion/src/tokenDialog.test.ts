import { describe, expect, it } from "vitest";
import { openTokenDialog, TOKEN_DIALOG_ID } from "./tokenDialog.ts";

function open() {
  const answer = openTokenDialog({ doc: document, language: "en", theme: "light", shadowMode: "open", isUserEvent: () => true });
  const host = document.getElementById(TOKEN_DIALOG_ID)!;
  const root = host.shadowRoot!;
  return { answer, host, input: root.querySelector("input")!, form: root.querySelector("form")! };
}

describe("the Device Token dialog", () => {
  it("stays open when the Learner clicks into the field", async () => {
    // A click inside the shadow root reaches the host with the host as its target, so it
    // must not count as a click on the backdrop.
    const { answer, host, input, form } = open();
    input.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(host.isConnected).toBe(true);

    input.value = " vjt-token ";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await expect(answer).resolves.toBe("vjt-token");
  });

  it("closes without a token when the Learner clicks the backdrop", async () => {
    const { answer, host } = open();
    host.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await expect(answer).resolves.toBeNull();
    expect(host.isConnected).toBe(false);
  });
});
