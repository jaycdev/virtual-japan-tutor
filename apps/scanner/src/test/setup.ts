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

afterEach(() => {
  cleanup();
});
