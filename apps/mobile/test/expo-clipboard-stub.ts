// expo-clipboard binds to the native module host. Under jsdom there is no
// system clipboard: this one remembers what it was asked to copy, and a test
// can make the next copy fail (the way a denied or broken clipboard does).
export const clipboardWrites: string[] = [];

let failure: Error | null = null;

/** Makes the next setStringAsync reject, once. */
export function failNextCopy(error: Error = new Error("clipboard unavailable")) {
  failure = error;
}

export async function setStringAsync(text: string): Promise<boolean> {
  if (failure) {
    const error = failure;
    failure = null;
    throw error;
  }
  clipboardWrites.push(text);
  return true;
}
