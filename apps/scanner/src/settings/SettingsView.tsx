import { useInterfaceLanguage, useT, type InterfaceLanguage, type StringKey, type TranslateParams } from "@vjt/core";
import { useMemo, useState, type FormEvent } from "react";

import { createScannerApi } from "../api/scannerApi.ts";
import { useBridge } from "../app/bridge.tsx";
import { useSettingsView } from "../app/settingsView.tsx";
import { T, TableText } from "../components/Text.tsx";
import { Button, Field, Note, Notice, TextInput } from "../components/ui.tsx";
import type { AudioStatus, SettingsView as SavedView } from "../ipc/types.ts";
import {
  buildSave,
  fieldErrors,
  initialValues,
  planTest,
  refusedHotkeys,
  testMessage,
  type FieldErrors,
  type FormValues,
} from "./form.ts";
import { HotkeyField } from "./HotkeyField.tsx";
import { useAudioDevices, useAudioState } from "./useAudio.ts";
import { displayHotkey } from "./validate.ts";

/** An example of the address, shown faintly in the empty field. */
const EXAMPLE_ADDRESS = "http://192.168.1.20:8080";

interface Msg {
  key: StringKey;
  params?: TranslateParams;
}

type FieldName = keyof FieldErrors;
type Errors = Partial<Record<FieldName, Msg>>;

type TestState = { status: "idle" } | { status: "running" } | { status: "done"; message: Msg; ok: boolean };
type SaveState = { status: "idle" } | { status: "saving" } | { status: "saved" } | { status: "failed"; message: string };

function AudioStatusText({ status }: { status: AudioStatus }) {
  switch (status) {
    case "recording":
      return <T k="scanner.audioStatusRecording" />;
    case "paused":
      return <T k="scanner.audioStatusPaused" />;
    case "noDevice":
      return <T k="scanner.audioStatusNoDevice" />;
  }
}

function MsgText({ msg }: { msg: Msg }) {
  const { t } = useT();
  return <TableText segments={t(msg.key, msg.params)} />;
}

function toErrors(found: FieldErrors): Errors {
  const errors: Errors = {};
  if (found.serverUrl) errors.serverUrl = { key: found.serverUrl };
  if (found.token) errors.token = { key: found.token };
  if (found.selectHotkey) errors.selectHotkey = { key: found.selectHotkey };
  if (found.repeatHotkey) errors.repeatHotkey = { key: found.repeatHotkey };
  return errors;
}

export function SettingsView() {
  const state = useSettingsView();
  if (state.status === "loading") return <main className="p-6" aria-busy="true" />;
  return <SettingsForm initial={state.view} />;
}

function SettingsForm({ initial }: { initial: SavedView }) {
  const { bridge, commands } = useBridge();
  const { options } = useInterfaceLanguage();
  const { tp } = useT();
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState<FormValues>(() => initialValues(initial));
  const [errors, setErrors] = useState<Errors>({});
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const audio = useAudioState();
  const devices = useAudioDevices();

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((current) => ({ ...current, [key]: value }));
    setSave({ status: "idle" });
  };

  // An unreadable settings file is not a first run: the defaults shown are not the Learner's.
  const needsSetup = !saved.loadError && (saved.settings.serverUrl === "" || !saved.hasToken);
  const inactive = useMemo(
    () =>
      refusedHotkeys(saved.hotkeyStatus, {
        selectHotkey: saved.settings.hotkeys.selectBox,
        repeatHotkey: saved.settings.hotkeys.repeatBox,
      }),
    [saved],
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const built = buildSave(values, { serverUrl: saved.settings.serverUrl, hasToken: saved.hasToken });
    if (!built.ok) {
      setErrors(toErrors(fieldErrors(built.issues)));
      setSave({ status: "idle" });
      return;
    }
    setErrors({});
    setSave({ status: "saving" });
    const result = await commands.saveSettings(built.settings, built.token);
    if (result.ok) {
      setSaved(result.view);
      setValues((current) => ({ ...current, token: "", removeToken: false, serverUrl: result.view.settings.serverUrl }));
      setSave({ status: "saved" });
      return;
    }
    const { error } = result;
    if (error.kind === "invalid") {
      setErrors(toErrors(fieldErrors(error.detail)));
      setSave({ status: "idle" });
    } else if (error.kind === "hotkey") {
      const next: Errors = {};
      for (const { field, hotkey } of refusedHotkeys(error.detail, values)) {
        next[field] = { key: "scanner.hotkeyRegisterFailed", params: { hotkey: displayHotkey(hotkey) } };
      }
      setErrors(next);
      setSave({ status: "idle" });
    } else {
      setSave({ status: "failed", message: error.detail });
    }
  }

  async function onTest() {
    const plan = planTest(values, { serverUrl: saved.settings.serverUrl, hasToken: saved.hasToken });
    if (!plan.ok) {
      setTest({ status: "done", ok: false, message: { key: plan.key } });
      return;
    }
    setTest({ status: "running" });
    const outcome = await createScannerApi(bridge.invoke, plan.override).testConnection();
    setTest({ status: "done", ok: outcome.kind === "ok", message: testMessage(outcome) });
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-5 p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-title font-semibold">
          <T k="scanner.settingsTitle" />
        </h1>
        <Note>
          <T k="scanner.settingsIntro" />
        </Note>
      </header>

      {saved.loadError ? (
        <Notice tone="warning" role="alert" data-testid="settings-unreadable">
          <MsgText msg={{ key: "scanner.settingsUnreadable", params: { message: saved.loadError } }} />
        </Notice>
      ) : null}

      {saved.tokenError ? (
        <Notice tone="warning" role="alert" data-testid="token-unreadable">
          <MsgText msg={{ key: "scanner.tokenUnreadable", params: { message: saved.tokenError } }} />
        </Notice>
      ) : null}

      {needsSetup ? (
        <Notice role="status">
          <T k="scanner.firstRun" />
        </Notice>
      ) : null}

      {inactive.map(({ field, hotkey }) => (
        <Notice key={field} tone="warning" role="alert">
          <MsgText msg={{ key: "scanner.hotkeyInactive", params: { hotkey: displayHotkey(hotkey) } }} />
        </Notice>
      ))}

      <form className="flex flex-col gap-5" onSubmit={(event) => void onSubmit(event)} noValidate>
        <Field
          id="scanner-server"
          label={<T k="scanner.serverLabel" />}
          hint={<T k="scanner.serverHint" />}
          error={errors.serverUrl ? <MsgText msg={errors.serverUrl} /> : undefined}
        >
          {(control) => (
            <TextInput
              {...control}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={EXAMPLE_ADDRESS}
              value={values.serverUrl}
              onChange={(event) => set("serverUrl", event.target.value)}
            />
          )}
        </Field>

        <div className="flex flex-col gap-2">
          <Field
            id="scanner-token"
            label={<T k="scanner.tokenLabel" />}
            hint={<T k="scanner.tokenHint" />}
            error={errors.token ? <MsgText msg={errors.token} /> : undefined}
          >
            {(control) => (
              <TextInput
                {...control}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={values.token}
                onChange={(event) => set("token", event.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Note>
              {values.removeToken ? (
                <T k="scanner.tokenWillRemove" />
              ) : saved.hasToken ? (
                <T k="scanner.tokenSaved" />
              ) : (
                <T k="scanner.tokenNone" />
              )}
            </Note>
            {saved.hasToken ? (
              <Button variant="ghost" onClick={() => set("removeToken", !values.removeToken)}>
                {values.removeToken ? <T k="scanner.tokenKeep" /> : <T k="scanner.tokenRemove" />}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div>
            <Button variant="outline" onClick={() => void onTest()} disabled={test.status === "running"}>
              {test.status === "running" ? <T k="scanner.testing" /> : <T k="scanner.testConnection" />}
            </Button>
          </div>
          <div aria-live="polite">
            {test.status === "done" ? (
              <Notice tone={test.ok ? "success" : "warning"} data-testid="test-result">
                <MsgText msg={test.message} />
              </Notice>
            ) : null}
          </div>
        </div>

        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-title-sm font-semibold">
            <T k="scanner.hotkeysHeading" />
          </legend>
          <HotkeyField
            id="scanner-hotkey-select"
            label={<T k="scanner.hotkeySelectLabel" />}
            hint={<T k="scanner.hotkeySelectHint" />}
            value={values.selectHotkey}
            error={errors.selectHotkey ? <MsgText msg={errors.selectHotkey} /> : undefined}
            onChange={(hotkey) => set("selectHotkey", hotkey)}
          />
          <HotkeyField
            id="scanner-hotkey-repeat"
            label={<T k="scanner.hotkeyRepeatLabel" />}
            hint={<T k="scanner.hotkeyRepeatHint" />}
            value={values.repeatHotkey}
            error={errors.repeatHotkey ? <MsgText msg={errors.repeatHotkey} /> : undefined}
            onChange={(hotkey) => set("repeatHotkey", hotkey)}
          />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-title-sm font-semibold">
            <T k="scanner.audioHeading" />
          </legend>
          <div className="flex flex-wrap items-center gap-3">
            <Notice tone={audio?.status === "noDevice" ? "warning" : "info"} role="status" data-testid="audio-status">
              {audio ? <AudioStatusText status={audio.status} /> : <T k="scanner.audioStatusNoDevice" />}
            </Notice>
            {audio ? (
              <Button variant="outline" onClick={() => void commands.setAudioPaused(!audio.paused)}>
                {audio.paused ? <T k="scanner.audioResume" /> : <T k="scanner.audioPause" />}
              </Button>
            ) : null}
          </div>
          <Field id="scanner-audio-device" label={<T k="scanner.audioDeviceLabel" />} hint={<T k="scanner.audioDeviceHint" />}>
            {(control) => (
              <select
                {...control}
                className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-body text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={values.audioDevice}
                onChange={(event) => set("audioDevice", event.target.value)}
              >
                <option value="">{tp("scanner.audioDeviceDefault")}</option>
                {devices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                  </option>
                ))}
                {values.audioDevice !== "" && !devices.some((device) => device.id === values.audioDevice) ? (
                  <option value={values.audioDevice}>{tp("scanner.audioDeviceMissing")}</option>
                ) : null}
              </select>
            )}
          </Field>
        </fieldset>

        <Field id="scanner-language" label={<T k="language.legend" />} hint={<T k="scanner.languageHint" />}>
          {(control) => (
            <select
              {...control}
              className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-body text-card-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={values.interfaceLanguage}
              onChange={(event) => set("interfaceLanguage", event.target.value as InterfaceLanguage)}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </Field>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.status === "saving"}>
            {save.status === "saving" ? <T k="scanner.saving" /> : <T k="scanner.save" />}
          </Button>
          <Button variant="ghost" onClick={() => void commands.hideWindow()}>
            <T k="scanner.close" />
          </Button>
          <div aria-live="polite" className="text-small">
            {save.status === "saved" ? <T k="scanner.saved" /> : null}
            {save.status === "failed" ? (
              <span role="alert" className="text-destructive">
                <MsgText msg={{ key: "scanner.saveFailed", params: { message: save.message } }} />
              </span>
            ) : null}
          </div>
        </div>
      </form>
    </main>
  );
}
