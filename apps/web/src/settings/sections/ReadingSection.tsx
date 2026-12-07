// Reading (ui-plan 4.7; ported from apps/mobile ReadingSettingsSection): the
// translation blur and the Lookup hold, which the Story reader reads directly,
// and the Read Aloud voice (issue #143), which the server uses to speak.
import { useState, type FormEvent } from "react";
import { parseLookupHold, useReadingSettings, useT } from "@vjt/core";

import { T } from "@/components/Text";
import { Button } from "@/components/ui/button";
import { ErrorState, SkeletonLines } from "../../components/states.tsx";
import { useSession } from "../../session/session.tsx";
import { Note, SaveStatus, SectionBody, SwitchField, TextField, type SaveState } from "../parts.tsx";

export function ReadingSection() {
  const { language } = useT();
  const { client } = useSession();
  const reading = useReadingSettings(client);
  // The Lookup hold as typed; null until the Learner edits it.
  const [hold, setHold] = useState<string | null>(null);
  // The Read Aloud voice as typed; null until the Learner edits it.
  const [voice, setVoice] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });

  if (reading.state.status === "loading") return <SkeletonLines lines={3} />;
  if (reading.state.status === "error") {
    return (
      <ErrorState
        message={<T k="settings.readingLoadFailed" params={{ message: reading.state.message }} />}
        onRetry={reading.reload}
      />
    );
  }

  const stored = reading.state.settings;
  const holdValue = hold ?? String(stored.lookupHoldMs);
  const parsed = parseLookupHold(holdValue, language);
  const holdError = hold !== null && !parsed.ok ? <T k="settings.lookupHoldRule" /> : undefined;
  const voiceValue = voice ?? stored.speechVoice;
  const busy = save.kind === "saving";

  const toggleBlur = async (blurTranslation: boolean) => {
    setSave({ kind: "saving" });
    const res = await reading.setBlurTranslation(blurTranslation);
    setSave(res.ok ? { kind: "saved" } : { kind: "error", message: res.message });
  };

  const submitHold = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!parsed.ok) return;
    setSave({ kind: "saving" });
    const res = await reading.setLookupHoldMs(parsed.ms);
    if (res.ok) {
      setHold(null);
      setSave({ kind: "saved", message: <T k="settings.readingSaved" /> });
    } else setSave({ kind: "error", message: res.message });
  };

  const submitVoice = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = voiceValue.trim();
    if (next === "") return;
    setSave({ kind: "saving" });
    const res = await reading.setSpeechVoice(next);
    if (res.ok) {
      setVoice(null);
      setSave({ kind: "saved" });
    } else setSave({ kind: "error", message: res.message });
  };

  return (
    <SectionBody>
      <SwitchField
        id="reading-blur"
        label={<T k="settings.blurLabel" />}
        hint={<T k="settings.blurHint" />}
        checked={stored.blurTranslation}
        disabled={busy}
        onChange={(checked) => void toggleBlur(checked)}
      />

      <form className="flex flex-col gap-4" onSubmit={(event) => void submitHold(event)} noValidate>
        <Note>
          <T k="settings.holdNote" />
        </Note>
        <TextField
          id="reading-hold"
          label={<T k="settings.holdLabel" />}
          inputMode="numeric"
          autoComplete="off"
          value={holdValue}
          onChange={(event) => setHold(event.target.value)}
          disabled={busy}
          error={holdError}
        />
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={busy || !parsed.ok}>
            <T k="settings.saveReading" />
          </Button>
          <SaveStatus state={save} />
        </div>
      </form>

      <form className="flex flex-col gap-4" onSubmit={(event) => void submitVoice(event)} noValidate>
        <TextField
          id="reading-voice"
          label={<T k="settings.voiceLabel" />}
          hint={<T k="settings.voiceHint" />}
          autoComplete="off"
          spellCheck={false}
          value={voiceValue}
          onChange={(event) => setVoice(event.target.value)}
          disabled={busy}
        />
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={busy || voiceValue.trim() === "" || voiceValue.trim() === stored.speechVoice}>
            <T k="settings.saveVoice" />
          </Button>
        </div>
      </form>
    </SectionBody>
  );
}
