import { afterEach, describe, expect, it, vi } from "vitest";
import { themeOf, watchTheme } from "./theme.ts";

afterEach(() => document.documentElement.classList.remove("dark-theme"));

describe("the theme", () => {
  it("is dark when MaruMori marks <html> as dark, and light otherwise", () => {
    expect(themeOf(document)).toBe("light");
    document.documentElement.classList.add("dark-theme");
    expect(themeOf(document)).toBe("dark");
  });

  it("is told when the Learner switches theme, and only then", async () => {
    const seen = vi.fn();
    const stop = watchTheme(document, seen);

    document.documentElement.classList.add("dark-theme");
    await Promise.resolve();
    expect(seen).toHaveBeenLastCalledWith("dark");

    document.documentElement.classList.add("something-else");
    await Promise.resolve();
    expect(seen).toHaveBeenCalledTimes(1);

    document.documentElement.classList.remove("dark-theme", "something-else");
    await Promise.resolve();
    expect(seen).toHaveBeenLastCalledWith("light");
    expect(seen).toHaveBeenCalledTimes(2);

    stop();
    document.documentElement.classList.add("dark-theme");
    await Promise.resolve();
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
