import { afterEach, describe, expect, it, vi } from "vitest";
import { closeSettingsDialog, openSettingsDialog, SETTINGS_DIALOG_ID, type SettingsDialogOptions } from "./settingsDialog.ts";

const calls = () => ({
  onSaveToken: vi.fn(async (_token: string) => true),
  onClearToken: vi.fn(async () => true),
  onLanguage: vi.fn(),
  onShowBeforeAnswer: vi.fn(),
  onPreload: vi.fn(),
});

function open(overrides: Partial<SettingsDialogOptions> = {}) {
  const handlers = calls();
  const closed = openSettingsDialog({
    doc: document,
    settings: { language: "en", showBeforeAnswer: false, preload: true },
    hasToken: false,
    ...handlers,
    shadowMode: "open",
    isUserEvent: () => true,
    ...overrides,
  });
  const host = document.getElementById(SETTINGS_DIALOG_ID)!;
  const root = host.shadowRoot!;
  return {
    closed,
    host,
    root,
    handlers,
    token: () => root.querySelector<HTMLInputElement>("input[type=password]")!,
    save: () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Save")!,
    button: (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name),
    checkbox: (name: string) => [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((c) => c.parentElement?.textContent === name)!,
    radio: (name: string) => [...root.querySelectorAll<HTMLInputElement>("input[type=radio]")].find((r) => r.parentElement?.textContent === name)!,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const enter = (input: HTMLElement) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
const tab = (target: HTMLElement, shiftKey = false) => {
  const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

afterEach(() => {
  closeSettingsDialog(document);
  document.body.replaceChildren();
});

describe("the settings dialog's contents", () => {
  it("has the token field (a password field), the three languages and the two review options", () => {
    const d = open();
    expect(d.root.querySelector("h2")?.textContent).toBe("Companion settings");
    expect(d.token().type).toBe("password");
    // A browser must not take the token for a marumori.io login: not a form, and a "new" password.
    expect(d.token().autocomplete).toBe("new-password");
    expect(d.root.querySelector("form")).toBeNull();
    expect(d.root.textContent).toContain("Paste the Device Token you made in Settings > Connected devices.");
    expect([...d.root.querySelectorAll("input[type=radio]")].map((r) => r.parentElement?.textContent)).toEqual([
      "English",
      "日本語",
      "日本語（ふりがな）",
    ]);
    expect(d.radio("English").checked).toBe(true);
    expect(d.checkbox("Show the panel before answering").checked).toBe(false);
    expect(d.checkbox("Preload Mined Sentences").checked).toBe(true);
    expect(d.root.textContent).toContain("It has no effect while the panel shows before answering.");
  });

  it("says whether a token is saved without showing it, and offers Clear only when one is", () => {
    const none = open();
    expect(none.root.textContent).toContain("No Device Token is saved.");
    expect(none.button("Clear")).toBeUndefined();
    closeSettingsDialog(document);

    const saved = open({ hasToken: true });
    expect(saved.root.textContent).toContain("A Device Token is saved.");
    expect(saved.button("Clear")).toBeDefined();
    expect(saved.token().value).toBe("");
  });

  it("shows the choices it was given", () => {
    const d = open({ settings: { language: "ja", showBeforeAnswer: true, preload: false } });
    expect(d.radio("日本語").checked).toBe(true);
    expect(d.root.querySelector("h2")?.textContent).toBe("コンパニオンの設定");
    expect([...d.root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map((c) => c.checked)).toEqual([true, false]);
  });

  it("is a closed shadow root unless a test asks otherwise", () => {
    closeSettingsDialog(document);
    void openSettingsDialog({
      doc: document,
      settings: { language: "en", showBeforeAnswer: false, preload: true },
      hasToken: false,
      ...calls(),
    });
    expect(document.getElementById(SETTINGS_DIALOG_ID)?.shadowRoot).toBeNull();
  });

  it("is one dialog however often it is asked for", async () => {
    const first = open();
    const second = openSettingsDialog({ doc: document, settings: { language: "en", showBeforeAnswer: false, preload: true }, hasToken: false, ...calls() });
    expect(second).toBe(first.closed);
    expect(document.querySelectorAll(`#${SETTINGS_DIALOG_ID}`)).toHaveLength(1);
  });

  it("is made again when the page took the first one away", async () => {
    const first = open();
    first.host.remove();
    const again = open();
    expect(again.host).not.toBe(first.host);
    expect(document.querySelectorAll(`#${SETTINGS_DIALOG_ID}`)).toHaveLength(1);
    await expect(first.closed).resolves.toBeUndefined();
  });
});

describe("the Device Token in the dialog", () => {
  it("is saved trimmed, from the field only, and the field is emptied and the status changes", async () => {
    const d = open();
    type(d.token(), "  secret-token  ");
    d.save().click();
    await flush();
    expect(d.handlers.onSaveToken).toHaveBeenCalledWith("secret-token");
    expect(d.root.textContent).toContain("A Device Token is saved.");
    expect(d.token().value).toBe("");
    expect(d.button("Clear")).toBeDefined();
    expect(d.host.isConnected).toBe(true);
  });

  it("is saved with Enter in the field too, but not while an input method is composing", async () => {
    const d = open();
    type(d.token(), "secret-token");
    d.token().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    await flush();
    expect(d.handlers.onSaveToken).not.toHaveBeenCalled();
    enter(d.token());
    await flush();
    expect(d.handlers.onSaveToken).toHaveBeenCalledWith("secret-token");
  });

  it("is not saved when the field is empty", async () => {
    const d = open();
    type(d.token(), "   ");
    d.save().click();
    await flush();
    expect(d.handlers.onSaveToken).not.toHaveBeenCalled();
  });

  it("is not saved by an event a script made", async () => {
    const d = open({ isUserEvent: () => false });
    type(d.token(), "secret-token");
    d.save().click();
    enter(d.token());
    await flush();
    expect(d.handlers.onSaveToken).not.toHaveBeenCalled();
  });

  it("is cleared with Clear, and the status changes", async () => {
    const d = open({ hasToken: true });
    d.button("Clear")?.click();
    await flush();
    expect(d.handlers.onClearToken).toHaveBeenCalledTimes(1);
    expect(d.root.textContent).toContain("No Device Token is saved.");
    expect(d.button("Clear")).toBeUndefined();
  });

  it("is not cleared by a click a script made", async () => {
    const d = open({ hasToken: true, isUserEvent: () => false });
    d.button("Clear")?.click();
    await flush();
    expect(d.handlers.onClearToken).not.toHaveBeenCalled();
  });

  it("says so, and keeps what was typed out of the status, when the token could not be kept", async () => {
    const d = open({ onSaveToken: vi.fn(async () => false) });
    type(d.token(), "secret-token");
    d.save().click();
    await flush();
    expect(d.root.textContent).toContain("The token could not be saved");
    expect(d.root.textContent).not.toContain("A Device Token is saved.");
    expect(d.token().value).toBe("secret-token");
  });

  it("treats a handler that throws as a token that could not be kept", async () => {
    const d = open({
      onSaveToken: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    type(d.token(), "secret-token");
    d.save().click();
    await flush();
    expect(d.root.textContent).toContain("The token could not be saved");
  });
});

describe("the other settings in the dialog", () => {
  it("apply the moment they are changed, each reported once", () => {
    const d = open();
    d.radio("日本語").checked = true;
    d.radio("日本語").dispatchEvent(new Event("change", { bubbles: true }));
    expect(d.handlers.onLanguage).toHaveBeenCalledWith("ja");
    // The dialog itself is now in that language.
    expect(d.root.querySelector("h2")?.textContent).toBe("コンパニオンの設定");

    const show = d.checkbox("答える前にパネルを表示する");
    show.checked = true;
    show.dispatchEvent(new Event("change", { bubbles: true }));
    expect(d.handlers.onShowBeforeAnswer).toHaveBeenCalledWith(true);

    const preload = d.checkbox("採集した文を先読みする");
    preload.checked = false;
    preload.dispatchEvent(new Event("change", { bubbles: true }));
    expect(d.handlers.onPreload).toHaveBeenCalledWith(false);
    expect(d.handlers.onLanguage).toHaveBeenCalledTimes(1);
  });

  it("dim the note that the preload has no effect while the panel shows before answering", () => {
    const d = open();
    const note = () => d.root.querySelector(".note");
    expect(note()?.classList.contains("off")).toBe(false);
    d.checkbox("Show the panel before answering").checked = true;
    d.checkbox("Show the panel before answering").dispatchEvent(new Event("change", { bubbles: true }));
    expect(note()?.classList.contains("off")).toBe(true);
    // The preload choice itself is still the Learner's to make.
    expect(d.checkbox("Preload Mined Sentences").disabled).toBe(false);
  });

  it("keep their place when the dialog is drawn again", () => {
    const d = open();
    d.checkbox("Preload Mined Sentences").focus();
    d.radio("日本語").checked = true;
    d.radio("日本語").dispatchEvent(new Event("change", { bubbles: true }));
    expect(d.root.querySelector<HTMLInputElement>("input[type=radio]:checked")?.value).toBe("ja");
  });
});

describe("closing the dialog", () => {
  it("closes with its Close button", async () => {
    const d = open();
    d.button("Close")?.click();
    await expect(d.closed).resolves.toBeUndefined();
    expect(d.host.isConnected).toBe(false);
  });

  it("closes on Escape, wherever the focus is", async () => {
    const d = open();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await expect(d.closed).resolves.toBeUndefined();
    expect(d.host.isConnected).toBe(false);
  });

  it("closes on a click on the backdrop, not on a click inside the dialog", async () => {
    const d = open();
    d.root.querySelector(".dialog")?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    d.token().dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(d.host.isConnected).toBe(true);
    d.host.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await expect(d.closed).resolves.toBeUndefined();
    expect(d.host.isConnected).toBe(false);
  });

  it("stops listening for Escape once closed, and can be opened again", async () => {
    const first = open();
    first.button("Close")?.click();
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", heard);

    const second = open();
    expect(second.host.isConnected).toBe(true);
    expect(second.host).not.toBe(first.host);
  });
});

describe("keys in the dialog", () => {
  it("never reach the page: not what is typed, not a paste, not Enter", () => {
    const d = open();
    const heard = vi.fn();
    const types = [
      "keydown", "keyup", "keypress", "input", "beforeinput", "textInput",
      "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut",
    ];
    for (const name of types) {
      document.addEventListener(name, heard);
      window.addEventListener(name, heard);
    }
    for (const target of [d.token(), d.checkbox("Preload Mined Sentences"), d.radio("English"), d.button("Close")!]) {
      for (const name of types) target.dispatchEvent(new Event(name, { bubbles: true, composed: true }));
    }
    expect(heard).not.toHaveBeenCalled();
    for (const name of types) {
      document.removeEventListener(name, heard);
      window.removeEventListener(name, heard);
    }
  });
});

describe("focus in the dialog", () => {
  const focused = (d: ReturnType<typeof open>) => d.root.activeElement;

  it("starts in the token field", () => {
    const d = open();
    expect(focused(d)).toBe(d.token());
  });

  it("stays inside after Clear removes the button that had it, on the dialog itself", async () => {
    const d = open({ hasToken: true });
    d.button("Clear")?.focus();
    d.button("Clear")?.click();
    await flush();
    expect(d.button("Clear")).toBeUndefined();
    expect(d.root.activeElement).toBe(d.root.querySelector(".dialog"));
    // A key typed there is the dialog's, and never MaruMori's.
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    d.root.querySelector(".dialog")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    document.removeEventListener("keydown", heard);
    expect(heard).not.toHaveBeenCalled();
  });

  it("keeps a focused control's focus when the dialog is drawn again", () => {
    const d = open();
    d.radio("English").focus();
    d.radio("日本語").checked = true;
    d.radio("日本語").dispatchEvent(new Event("change", { bubbles: true }));
    expect(focused(d)).toBe(d.root.querySelector('[data-focus="language-en"]'));
  });

  it("wraps Tab from the last control to the first, and Shift+Tab from the first to the last", () => {
    const d = open();
    const controls = [...d.root.querySelectorAll<HTMLElement>("input, button")];
    const first = controls[0]!;
    const last = controls.at(-1)!;
    expect(last).toBe(d.button("Close"));
    last.focus();
    expect(tab(last).defaultPrevented).toBe(true);
    expect(focused(d)).toBe(first);
    expect(tab(first, true).defaultPrevented).toBe(true);
    expect(focused(d)).toBe(last);
  });

  it("leaves Tab between the controls in the middle to the browser", () => {
    const d = open();
    d.token().focus();
    expect(tab(d.token()).defaultPrevented).toBe(false);
    expect(tab(d.token(), true).defaultPrevented).toBe(true);
  });

  it("takes Tab from the dialog itself to the first control, and Shift+Tab to the last", () => {
    const d = open();
    const dialog = d.root.querySelector<HTMLElement>(".dialog")!;
    dialog.focus();
    tab(dialog);
    expect(focused(d)).toBe(d.token());
    dialog.focus();
    tab(dialog, true);
    expect(focused(d)).toBe(d.button("Close"));
  });
});
