import { describe, expect, it } from "vitest";

import {
  defaultSource,
  programKey,
  sourceMemoryChange,
  sourceSuggestions,
  windowTitle,
} from "./source.ts";

const WINDOW = { title: "Some Game - Chapter 3", process: "SomeGame" };

describe("the program a Source is remembered for", () => {
  it("is its process name in lowercase, the way Rust keys it", () => {
    expect(programKey("SomeGame")).toBe("somegame");
    expect(programKey("  Game ")).toBe("game");
  });

  it("is nothing when there was no window or no name", () => {
    expect(programKey("")).toBe("");
    expect(programKey("   ")).toBe("");
  });
});

describe("the window's title", () => {
  it("is trimmed, and empty without a window or a title", () => {
    expect(windowTitle(WINDOW)).toBe("Some Game - Chapter 3");
    expect(windowTitle({ title: "  x ", process: "p" })).toBe("x");
    expect(windowTitle({ title: "   ", process: "p" })).toBe("");
    expect(windowTitle(null)).toBe("");
  });

  it("is cut to what the server keeps, by characters", () => {
    expect([...windowTitle({ title: "出".repeat(150), process: "p" })]).toHaveLength(100);
  });
});

describe("the default Source", () => {
  it("is the window's title when nothing is remembered", () => {
    expect(defaultSource(WINDOW, {})).toEqual({ value: "Some Game - Chapter 3", remembered: false });
  });

  it("is what was remembered for the program, whatever the window's title now says", () => {
    expect(defaultSource({ ...WINDOW, title: "Some Game - Chapter 4" }, { somegame: "Some Game" })).toEqual({
      value: "Some Game",
      remembered: true,
    });
  });

  it("can be remembered as no Source at all", () => {
    expect(defaultSource(WINDOW, { somegame: "" })).toEqual({ value: "", remembered: true });
  });

  it("is empty with no window", () => {
    expect(defaultSource(null, { somegame: "x" })).toEqual({ value: "", remembered: false });
  });
});

describe("what saving does to the memory", () => {
  it("remembers a Source the Learner changed, for the program", () => {
    expect(sourceMemoryChange(WINDOW, {}, "Some Game")).toEqual({
      kind: "remember",
      program: "SomeGame",
      source: "Some Game",
    });
  });

  it("trims what it remembers", () => {
    expect(sourceMemoryChange(WINDOW, {}, "  Some Game ")).toMatchObject({ kind: "remember", source: "Some Game" });
  });

  it("remembers a cleared Source as no Source", () => {
    expect(sourceMemoryChange(WINDOW, {}, "  ")).toEqual({ kind: "remember", program: "SomeGame", source: "" });
  });

  it("does nothing when the Learner kept the default", () => {
    expect(sourceMemoryChange(WINDOW, {}, "Some Game - Chapter 3")).toEqual({ kind: "none" });
    expect(sourceMemoryChange(WINDOW, { somegame: "Some Game" }, "Some Game")).toEqual({ kind: "none" });
  });

  it("updates a remembered Source the Learner changed again", () => {
    expect(sourceMemoryChange(WINDOW, { somegame: "Some Game" }, "Some Game 2")).toMatchObject({
      kind: "remember",
      source: "Some Game 2",
    });
  });

  it("forgets it when the Learner went back to the window's title", () => {
    expect(sourceMemoryChange(WINDOW, { somegame: "Some Game" }, "Some Game - Chapter 3")).toEqual({
      kind: "forget",
      program: "SomeGame",
    });
  });

  it("remembers nothing without a program", () => {
    expect(sourceMemoryChange(null, {}, "Anything")).toEqual({ kind: "none" });
    expect(sourceMemoryChange({ title: "t", process: " " }, {}, "Anything")).toEqual({ kind: "none" });
  });
});

describe("the Sources offered as suggestions", () => {
  it("lists each named Source once, in the server's order, without the empty one", () => {
    expect(
      sourceSuggestions([
        { source: "Persona 5", count: 3 },
        { source: "", count: 4 },
        { source: "Persona 5", count: 1 },
        { source: "Steins;Gate", count: 2 },
      ]),
    ).toEqual(["Persona 5", "Steins;Gate"]);
  });
});
