import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

import "./matchers.ts";

configure({ asyncUtilTimeout: 5000 });

// jsdom has no object URLs; the picker makes one per picture.
let nextUrl = 0;
beforeEach(() => {
  if (typeof URL.createObjectURL !== "function" || !("mock" in URL.createObjectURL)) {
    URL.createObjectURL = () => `blob:test/${++nextUrl}`;
    URL.revokeObjectURL = () => undefined;
  }
});

// jsdom does not play media; the picker's play button only needs the element to say it did.
beforeEach(() => {
  // Some test files run without a DOM.
  if (typeof HTMLMediaElement === "undefined") return;
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function pause(this: HTMLMediaElement) {
    this.dispatchEvent(new Event("pause"));
  };
});

afterEach(() => {
  cleanup();
});
