// The Source box (GLOSSARY: Source): it starts as the window's title, or as the Source the
// Learner chose for this program before, suggests the Sources they already use, and says
// when saving will remember a change and how to forget what is remembered.

import { MAX_SOURCE_LENGTH, sentenceLength, useT } from "@vjt/core";
import { useId, type ReactNode } from "react";

import { T, TableText } from "../components/Text.tsx";
import { Button, Field, TextInput } from "../components/ui.tsx";

export interface SourceFieldProps {
  value: string;
  onChange(value: string): void;
  /** The Sources the Learner already uses, offered as suggestions. */
  suggestions: string[];
  /** The program the capture came from (its process name); `null` when there was no window. */
  program: string | null;
  /** A Source is remembered for this program now. */
  remembered: boolean;
  /** Saving would remember `value` for this program. */
  willRemember: boolean;
  onForget(): void;
  disabled?: boolean;
}

export function SourceField({ value, onChange, suggestions, program, remembered, willRemember, onForget, disabled }: SourceFieldProps) {
  const { t, tp } = useT();
  const listId = useId();
  const tooLong = sentenceLength(value.trim()) > MAX_SOURCE_LENGTH;

  let note: ReactNode;
  if (program === null) note = <T k="scanner.pickerSourceHint" />;
  else if (willRemember) note = <TableText segments={t("scanner.pickerSourceWillRemember", { program })} />;
  else if (remembered) note = <TableText segments={t("scanner.pickerSourceRemembered", { program })} />;
  else note = <T k="scanner.pickerSourceHint" />;

  return (
    <div className="flex flex-col gap-1.5">
      <Field
        id="picker-source"
        label={<T k="mining.sourceLabel" />}
        hint={note}
        error={tooLong ? <T k="errors.invalid_source" /> : undefined}
      >
        {(control) => (
          <TextInput
            {...control}
            value={value}
            list={listId}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </Field>
      <datalist id={listId}>
        {suggestions.map((source) => (
          <option key={source} value={source} />
        ))}
      </datalist>
      {program !== null && remembered ? (
        <div>
          <Button
            variant="outline"
            onClick={onForget}
            disabled={disabled}
            aria-label={tp("scanner.pickerSourceForgetAria", { program })}
          >
            <T k="scanner.pickerSourceForget" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
