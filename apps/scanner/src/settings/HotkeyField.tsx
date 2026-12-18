import type { ReactNode } from "react";
import { useState } from "react";

import { T } from "../components/Text.tsx";
import { displayHotkey, hotkeyFromKeyEvent } from "./validate.ts";

/**
 * A hotkey is recorded, not typed: press the button, then the keys. Esc stops recording without
 * changing anything (Esc is not offered as a hotkey key, so it is free for this).
 */
export function HotkeyField({
  id,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  id: string;
  label: ReactNode;
  hint: ReactNode;
  value: string;
  error?: ReactNode;
  onChange(hotkey: string): void;
}) {
  const [recording, setRecording] = useState(false);
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-body font-semibold text-foreground">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <button
          id={id}
          type="button"
          aria-labelledby={`${id}-label ${id}-value`}
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          aria-invalid={error ? true : undefined}
          className="min-h-11 min-w-48 rounded-md border border-input bg-card px-3 py-2 text-left text-body text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive"
          onClick={() => setRecording(true)}
          onBlur={() => setRecording(false)}
          onKeyDown={(event) => {
            if (!recording) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape") {
              setRecording(false);
              return;
            }
            const hotkey = hotkeyFromKeyEvent(event.nativeEvent);
            if (hotkey === null) return; // only modifiers so far: wait for the key
            onChange(hotkey);
            setRecording(false);
          }}
        >
          <span id={`${id}-value`}>{recording ? <T k="scanner.hotkeyRecording" /> : displayHotkey(value)}</span>
        </button>
        {recording ? null : (
          <span className="text-small text-muted-foreground">
            <T k="scanner.hotkeyChange" />
          </span>
        )}
      </div>
      <p id={hintId} className="text-small text-muted-foreground">
        {hint}
      </p>
      {error ? (
        <p id={errorId} role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
