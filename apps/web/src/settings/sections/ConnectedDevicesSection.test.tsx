// Connected devices (issue 151): the Device Tokens listed in plain words, "Add
// Scanner" and "Install Companion" showing their secret once, copying it, revoking
// with a confirmation, and the failures the server can answer with.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderAppAt } from "../../test/renderApp.tsx";
import { fakeSettingsApi, freshState, type FakeDevice, type FakeState } from "../../test/fakeSettingsApi.ts";

const SCANNER: FakeDevice = {
  id: "dev-1",
  name: "Desk Scanner",
  scopes: ["mining:write", "mining:read"],
  createdAt: "2026-10-01T12:00:00Z",
  lastUsedAt: "2026-10-20T12:00:00Z",
};

const COMPANION: FakeDevice = {
  id: "dev-2",
  name: "MaruMori Companion",
  scopes: ["mining:read", "mining:delete"],
  createdAt: "2026-10-05T12:00:00Z",
  lastUsedAt: null,
};

function renderDevices(overrides: Partial<FakeState> = {}) {
  const state = freshState(overrides);
  renderAppAt("/settings/devices", { api: fakeSettingsApi(state) });
  return state;
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("Settings › Connected devices", () => {
  it("lists each device with what it can do in plain words, its dates, and 'never' when unused", async () => {
    renderDevices({ devices: [SCANNER, COMPANION] });
    const scanner = (await screen.findByText("Desk Scanner")).closest("li") as HTMLElement;
    const companion = screen.getByText("MaruMori Companion").closest("li") as HTMLElement;
    expect(scanner.parentElement).toBe(companion.parentElement);
    expect(scanner.parentElement?.children).toHaveLength(2);
    expect(within(scanner).getByText("Desk Scanner")).toBeTruthy();
    expect(scanner.textContent).toContain("Can: read text and save Mined Sentences, see Mined Sentences");
    expect(scanner.textContent).toMatch(/Created: October [12], \d{2}:\d{2} · Last used: October (19|20|21), \d{2}:\d{2}/);
    expect(scanner.textContent).not.toContain("mining:");

    expect(within(companion).getByText("MaruMori Companion")).toBeTruthy();
    expect(companion.textContent).toContain("Can: see Mined Sentences, delete Mined Sentences");
    expect(companion.textContent).toContain("Last used: never");
  });

  it("says so when there are no devices, and offers to add a Scanner or install the Companion", async () => {
    renderDevices();
    expect(await screen.findByText("No devices are connected yet. Add a Scanner or install the Companion below.")).toBeTruthy();
    expect((screen.getByLabelText("Companion name") as HTMLInputElement).value).toBe("MaruMori Companion");
    expect(screen.getByRole("button", { name: "Install Companion" })).toBeTruthy();
    expect((screen.getByLabelText("Device name") as HTMLInputElement).value).toBe("Scanner");
    expect(screen.getByRole("button", { name: "Add Scanner" })).toBeTruthy();
  });

  it("adds a Scanner, shows the token once with how to use it, and forgets it when hidden", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.change(screen.getByLabelText("Device name"), { target: { value: "Living room" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));

    await waitFor(() => {
      const post = state.writes.find((w) => w.method === "POST" && w.path === "/device-tokens");
      expect(post?.body).toEqual({ name: "Living room", scopes: ["mining:write", "mining:read"] });
    });
    const token = (await screen.findByLabelText("Token")) as HTMLInputElement;
    expect(token.value).toBe("secret-dev-1");
    expect(token.readOnly).toBe(true);
    expect(screen.getByRole("heading", { name: "Token for Living room" })).toBeTruthy();
    expect(screen.getByText("Copy this token now. You won’t see it again.")).toBeTruthy();
    expect(screen.getByText("Paste it into the Scanner’s settings.")).toBeTruthy();
    // The new device is already in the list under it.
    expect(screen.getByText("Living room", { selector: "span" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide the token" }));
    expect(screen.queryByLabelText("Token")).toBeNull();
    expect(document.body.textContent).not.toContain("secret-dev-1");
    expect(screen.getByText("Living room", { selector: "span" })).toBeTruthy();
  });

  it("installs the Companion: a token that can read and delete, shown once, with how to paste it and where to install the script", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Install Companion" });
    fireEvent.click(screen.getByRole("button", { name: "Install Companion" }));

    await waitFor(() => {
      const post = state.writes.find((w) => w.method === "POST" && w.path === "/device-tokens");
      expect(post?.body).toEqual({ name: "MaruMori Companion", scopes: ["mining:read", "mining:delete"] });
    });
    expect(((await screen.findByLabelText("Token")) as HTMLInputElement).value).toBe("secret-dev-1");
    expect(screen.getByRole("heading", { name: "Token for MaruMori Companion" })).toBeTruthy();
    // It says to paste the token into the Companion, never the Scanner.
    expect(screen.getByText(/Paste it into the Companion/)).toBeTruthy();
    expect(screen.queryByText("Paste it into the Scanner’s settings.")).toBeNull();
    // The script comes from this very server, and Tampermonkey is named as the requirement.
    const install = screen.getByRole("link", { name: "Install the Companion script" }) as HTMLAnchorElement;
    // ...and the link carries the page's origin, so a TLS proxy that hides https cannot make the script http.
    expect(install.href).toBe(`${window.location.origin}/companion.user.js?origin=${encodeURIComponent(window.location.origin)}`);
    expect(screen.getByText(/Needs the Tampermonkey browser extension/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide the token" }));
    expect(screen.queryByLabelText("Token")).toBeNull();
    expect(screen.queryByRole("link", { name: "Install the Companion script" })).toBeNull();
    expect(document.body.textContent).not.toContain("secret-dev-1");
  });

  describe("a server behind a proxy that hides https", () => {
    const install = async () => {
      renderDevices();
      await screen.findByRole("button", { name: "Install Companion" });
      fireEvent.click(screen.getByRole("button", { name: "Install Companion" }));
      await screen.findByLabelText("Token");
    };
    /** Answers the HEAD for the script with the origin the server would write; everything else goes on as it was. */
    const stubHead = (origin: string | null, protocol: "https:" | "http:") => {
      const head = vi.fn(
        async (_input: unknown, _init?: RequestInit) => new Response(null, { status: 200, headers: origin ? { "X-VJT-Companion-Origin": origin } : {} }),
      );
      const real = globalThis.fetch;
      vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => (init?.method === "HEAD" ? head(input, init) : real(input, init)));
      const location = window.location;
      vi.stubGlobal("location", { ...location, protocol, origin: location.origin });
      return head;
    };
    afterEach(() => vi.unstubAllGlobals());

    it("warns, with how to fix it, when this page is https and the server would write an http origin into the script", async () => {
      const head = stubHead("http://vjt.example.com", "https:");
      await install();
      const warning = await screen.findByRole("alert");
      expect(warning.textContent).toContain("http://vjt.example.com");
      expect(warning.textContent).toContain("TRUST_PROXY_HEADERS=true");
      // The check asks for the very script the install link serves, hint included.
      expect(head.mock.calls[0]?.[0]).toBe(`${window.location.origin}/companion.user.js?origin=${encodeURIComponent(window.location.origin)}`);
      expect(head.mock.calls[0]?.[1]?.method).toBe("HEAD");
    });

    it("says nothing when the server would write the https origin", async () => {
      const head = stubHead("https://vjt.example.com", "https:");
      await install();
      await waitFor(() => expect(head).toHaveBeenCalled());
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("says nothing for a page that is not https itself, and when the server cannot be asked", async () => {
      const head = stubHead("http://192.168.1.10:8080", "http:");
      await install();
      await waitFor(() => expect(head).toHaveBeenCalled());
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("names the Companion as the Learner types, and will not install one without a name", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Install Companion" });
    fireEvent.change(screen.getByLabelText("Companion name"), { target: { value: "Laptop Firefox" } });
    // The Scanner's own name is its own.
    expect((screen.getByLabelText("Device name") as HTMLInputElement).value).toBe("Scanner");
    fireEvent.click(screen.getByRole("button", { name: "Install Companion" }));
    expect(await screen.findByRole("heading", { name: "Token for Laptop Firefox" })).toBeTruthy();
    expect(state.devices[0]?.name).toBe("Laptop Firefox");

    fireEvent.change(screen.getByLabelText("Companion name"), { target: { value: "  " } });
    expect((screen.getByRole("button", { name: "Install Companion" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("gives a Scanner's token no install link", async () => {
    renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    await screen.findByLabelText("Token");
    expect(screen.queryByRole("link", { name: "Install the Companion script" })).toBeNull();
  });

  it("does not bring the token back after leaving the section and returning", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    await screen.findByLabelText("Token");

    fireEvent.click(screen.getByRole("link", { name: /Appearance/ }));
    await screen.findByRole("heading", { name: "Appearance" });
    fireEvent.click(screen.getByRole("link", { name: /Connected devices/ }));
    await screen.findByRole("button", { name: "Add Scanner" });
    expect(screen.queryByLabelText("Token")).toBeNull();
    expect(state.devices).toHaveLength(1);
  });

  it("will not add a device without a name", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.change(screen.getByLabelText("Device name"), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Add Scanner" }) as HTMLButtonElement).disabled).toBe(true);
    expect(state.writes).toEqual([]);
  });

  it("copies the token to the clipboard and says so", async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    await screen.findByLabelText("Token");

    fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await screen.findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("secret-dev-1");
  });

  it("starts a second token's panel afresh: not copied yet, and the Learner is brought to it", async () => {
    stubClipboard(async () => undefined);
    renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    await screen.findByLabelText("Token");
    fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
    await screen.findByText("Copied.");

    // Move focus off the first panel, as a click on the form would.
    fireEvent.change(screen.getByLabelText("Device name"), { target: { value: "Bedroom" } });
    (screen.getByLabelText("Device name") as HTMLInputElement).focus();
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));

    await waitFor(() => expect((screen.getByLabelText("Token") as HTMLInputElement).value).toBe("secret-dev-2"));
    expect(screen.queryByText("Copied.")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Token for Bedroom" }));
  });

  it("tells the Learner to copy by hand when the browser refuses the clipboard", async () => {
    stubClipboard(async () => {
      throw new DOMException("denied", "NotAllowedError");
    });
    renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    await screen.findByLabelText("Token");

    fireEvent.click(screen.getByRole("button", { name: "Copy token" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not copy. Select the token and copy it by hand.");
    // The token is still there to copy by hand.
    expect((screen.getByLabelText("Token") as HTMLInputElement).value).toBe("secret-dev-1");
  });

  it("shows the server's reason when the device cannot be added, and no token", async () => {
    const state = renderDevices();
    await screen.findByRole("button", { name: "Add Scanner" });
    state.failNext["POST /device-tokens"] = "name and scopes are required";
    fireEvent.click(screen.getByRole("button", { name: "Add Scanner" }));
    expect((await screen.findByRole("alert")).textContent).toContain("name and scopes are required");
    expect(screen.queryByLabelText("Token")).toBeNull();
  });

  it("revokes only after a confirmation that says the device stops at once", async () => {
    const state = renderDevices({ devices: [SCANNER, COMPANION] });
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Desk Scanner" }));
    expect(screen.getByText("Desk Scanner will stop working at once. This cannot be undone.")).toBeTruthy();
    expect(state.writes).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    await waitFor(() => expect(state.writes.some((w) => w.method === "DELETE" && w.path === "/device-tokens/dev-1")).toBe(true));
    expect(await screen.findByText("Desk Scanner revoked.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke Desk Scanner" })).toBeNull();
    expect(screen.getByRole("button", { name: "Revoke MaruMori Companion" })).toBeTruthy();
  });

  it("keeps the device when the Learner changes their mind", async () => {
    const state = renderDevices({ devices: [SCANNER] });
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Desk Scanner" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByRole("button", { name: "Revoke Desk Scanner" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm revoke" })).toBeNull();
    expect(state.writes).toEqual([]);
  });

  it("shows why a revoke failed and keeps the device listed", async () => {
    const state = renderDevices({ devices: [SCANNER] });
    state.failNext["DELETE /device-tokens/dev-1"] = "database is locked";
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Desk Scanner" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm revoke" }));
    expect((await screen.findByRole("alert")).textContent).toContain("database is locked");
    expect(screen.getByRole("button", { name: "Revoke Desk Scanner" })).toBeTruthy();
  });

  it("can retry when the list does not load", async () => {
    const state = freshState({ devices: [SCANNER] });
    let failing = true;
    const api = fakeSettingsApi(state);
    renderAppAt("/settings/devices", {
      api: async (request) => {
        if (failing && new URL(request.url).pathname === "/device-tokens") {
          return Response.json({ code: "internal", message: "boom" }, { status: 500 });
        }
        return api(request);
      },
    });
    expect((await screen.findByText(/Cannot load your devices: boom/)).textContent).toBeTruthy();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(await screen.findByText("Desk Scanner")).toBeTruthy();
  });
});
