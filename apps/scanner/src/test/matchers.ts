// The few DOM matchers the Scanner tests use, written here so the app needs no extra
// dependency for them.

import { expect } from "vitest";

interface DomMatchers<R = unknown> {
  toBeInTheDocument(): R;
  toBeEnabled(): R;
  toHaveValue(value: string): R;
  toHaveTextContent(text: string | RegExp): R;
  toHaveAttribute(name: string, value: string): R;
  toBeChecked(): R;
  toBeDisabled(): R;
  toBeEmptyDOMElement(): R;
}

declare module "vitest" {
  // The same type parameters vitest declares, so the interfaces merge.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unused-vars
  interface Assertion<R extends void | Promise<void> = void, T = unknown> extends DomMatchers<R> {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface AsymmetricMatchersContaining extends DomMatchers {}
}

expect.extend({
  toBeInTheDocument(received: unknown) {
    const pass = received instanceof Element && received.ownerDocument.contains(received);
    return { pass, message: () => `expected the element ${pass ? "not " : ""}to be in the document` };
  },
  toBeEnabled(received: unknown) {
    const pass = received instanceof HTMLElement && !(received as HTMLButtonElement).disabled;
    return { pass, message: () => `expected the element ${pass ? "not " : ""}to be enabled` };
  },
  toHaveValue(received: unknown, expected: string) {
    const actual = (received as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    return {
      pass: actual === expected,
      message: () => `expected the value to ${actual === expected ? "not " : ""}be ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      actual,
      expected,
    };
  },
  toHaveTextContent(received: unknown, expected: string | RegExp) {
    const actual = ((received as Element | null)?.textContent ?? "").replace(/\s+/g, " ").trim();
    const pass = typeof expected === "string" ? actual.includes(expected) : expected.test(actual);
    return { pass, message: () => `expected the text ${JSON.stringify(actual)} ${pass ? "not " : ""}to match ${String(expected)}`, actual };
  },
  toHaveAttribute(received: unknown, name: string, expected: string) {
    const actual = (received as Element | null)?.getAttribute(name) ?? null;
    return {
      pass: actual === expected,
      message: () => `expected the attribute ${name} to ${actual === expected ? "not " : ""}be ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      actual,
      expected,
    };
  },
  toBeChecked(received: unknown) {
    const pass = received instanceof HTMLInputElement && received.checked;
    return { pass, message: () => `expected the box ${pass ? "not " : ""}to be checked` };
  },
  toBeDisabled(received: unknown) {
    const pass = received instanceof HTMLElement && (received as HTMLButtonElement).disabled === true;
    return { pass, message: () => `expected the element ${pass ? "not " : ""}to be disabled` };
  },
  toBeEmptyDOMElement(received: unknown) {
    const pass = received instanceof Element && received.innerHTML === "";
    return { pass, message: () => `expected the element ${pass ? "not " : ""}to be empty` };
  },
});
