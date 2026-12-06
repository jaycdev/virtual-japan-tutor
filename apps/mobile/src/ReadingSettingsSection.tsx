import type { ApiClient } from "@vjt/api-client";
import { parseLookupHold, useReadingSettings } from "@vjt/core";
import { useState } from "react";
import { Card } from "./components/ui/Card.tsx";
import { Field } from "./components/ui/Field.tsx";
import { SwitchRow } from "./components/ui/SwitchRow.tsx";
import { T } from "./components/Text.tsx";
import { ActionButton } from "./stories-parts.tsx";
import { InlineError, SkeletonBar } from "./state/states.tsx";
import { View } from "react-native";

/**
 * Reading preferences on mobile (#50, on the hub's tokens): the
 * translation-blur toggle and the Lookup hold threshold — how long a lookup
 * must be held before it counts as a Weak Signal. Both feed the Story
 * reader (#45) directly, which is why they live here and nowhere else.
 * The route provides the screen chrome (title, Back, scroll); this is the
 * section's content so first-run setup can embed it too.
 */
export function ReadingSettingsSection({ client }: { client: ApiClient }) {
  const reading = useReadingSettings(client);
  const [holdMs, setHoldMs] = useState<string | null>(null);
  // The Read Aloud voice as typed (issue #143); null until the Learner edits it.
  const [voice, setVoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);

  const stored = reading.state.status === "ready" ? reading.state.settings : null;
  const holdValue = holdMs ?? String(stored?.lookupHoldMs ?? 800);

  const saveHold = async () => {
    setError(undefined);
    setSaved(false);
    const parsed = parseLookupHold(holdValue);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setBusy(true);
    try {
      const res = await reading.setLookupHoldMs(parsed.ms);
      if (res.ok) {
        setHoldMs(null);
        setSaved(true);
      } else setError(res.message);
    } finally {
      setBusy(false);
    }
  };

  const voiceValue = voice ?? stored?.speechVoice ?? "";
  const saveVoice = async () => {
    const next = voiceValue.trim();
    if (next === "") return;
    setError(undefined);
    setSaved(false);
    setBusy(true);
    try {
      const res = await reading.setSpeechVoice(next);
      if (res.ok) {
        setVoice(null);
        setSaved(true);
      } else setError(res.message);
    } finally {
      setBusy(false);
    }
  };

  if (reading.state.status === "loading") {
    // Shaped like what replaces it: the toggle row and the field + Save.
    return (
      <View className="gap-4">
        <SkeletonBar width="100%" height={76} />
        <SkeletonBar width="70%" height={44} />
        <SkeletonBar width="100%" height={72} />
      </View>
    );
  }
  if (reading.state.status === "error") {
    return (
      <InlineError
        message={<T k="settings.readingLoadFailed" params={{ message: reading.state.message }} />}
        onRetry={reading.reload}
      />
    );
  }

  return (
    <View className="gap-4">
      <T k="mobile.readingHoldNote" className="text-body text-foreground" />
      <Card padded={false}>
        <SwitchRow
          label={<T k="settings.blurLabel" />}
          hint={<T k="mobile.readingBlurHint" />}
          value={stored?.blurTranslation ?? true}
          disabled={busy}
          onToggle={(blurTranslation) => void reading.setBlurTranslation(blurTranslation)}
          last
        />
      </Card>
      <Field
        label={<T k="settings.holdLabel" />}
        value={holdValue}
        onChangeText={setHoldMs}
        onSubmit={() => void saveHold()}
        keyboardType="number-pad"
        disabled={busy}
      />
      <ActionButton label={<T k="settings.saveReading" />} onPress={() => void saveHold()} filled disabled={busy} />
      <Field
        label={<T k="settings.voiceLabel" />}
        value={voiceValue}
        onChangeText={setVoice}
        onSubmit={() => void saveVoice()}
        disabled={busy}
      />
      <T k="settings.voiceHint" className="text-small text-muted-foreground" />
      <ActionButton
        label={<T k="settings.saveVoice" />}
        onPress={() => void saveVoice()}
        filled
        disabled={busy || voiceValue.trim() === "" || voiceValue.trim() === stored?.speechVoice}
      />
      {saved && (
        // The live-region wrapper is a View so a furigana line (a row of
        // columns) can sit inside it.
        <View role="status" accessibilityLiveRegion="polite">
          <T k="mobile.readingSavedNote" className="text-body text-success" />
        </View>
      )}
      {error && <InlineError message={error} />}
    </View>
  );
}
