import { describe, expect, it } from "vitest";
import { fakeGm } from "./test/fakeGm.ts";
import { createTokenStore } from "./tokenStore.ts";

describe("the token store", () => {
  it("has no token until one is set", async () => {
    expect(await createTokenStore(fakeGm()).get()).toBeNull();
  });

  it("keeps a token in the manager's storage, trimmed", async () => {
    const gm = fakeGm();
    const tokens = createTokenStore(gm);
    await tokens.set("  abc123  ");
    expect(await tokens.get()).toBe("abc123");
    expect(gm.store.get("deviceToken")).toBe("abc123");
  });

  it("forgets the token when set to nothing", async () => {
    const tokens = createTokenStore(fakeGm({ deviceToken: "abc123" }));
    await tokens.set("   ");
    expect(await tokens.get()).toBeNull();
  });

  it("reads a token another tab set", async () => {
    const gm = fakeGm();
    const tokens = createTokenStore(gm);
    gm.store.set("deviceToken", "from-another-tab");
    expect(await tokens.get()).toBe("from-another-tab");
  });
});
