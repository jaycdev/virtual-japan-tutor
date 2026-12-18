// What the settings window does with what the Learner typed, as plain functions: the form's
// values become the save, each problem becomes the sentence next to its field, and the
// connection test is planned. No React here, so each rule has a test.

import type { InterfaceLanguage, StringKey, TranslateParams } from "@vjt/core";

import type { ConnectionOutcome } from "../api/scannerApi.ts";
import type { RequestOverride } from "../api/tauriFetch.ts";
import type {
  HotkeyIssue,
  HotkeyStatus,
  SettingsInput,
  SettingsIssue,
  SettingsView,
  TokenChange,
  UrlIssue,
} from "../ipc/types.ts";
import { checkHotkeys, checkServerUrl, hasTokenText, serverUrlProblem } from "./validate.ts";

export interface FormValues {
  serverUrl: string;
  /** What was pasted into the token field; empty keeps whatever is saved. */
  token: string;
  /** The Learner asked to remove the saved token. */
  removeToken: boolean;
  interfaceLanguage: InterfaceLanguage;
  selectHotkey: string;
  repeatHotkey: string;
  /** The output device to record by its id; empty is the default output device. */
  audioDevice: string;
}

export function initialValues(view: SettingsView): FormValues {
  return {
    serverUrl: view.settings.serverUrl,
    token: "",
    removeToken: false,
    interfaceLanguage: view.settings.interfaceLanguage,
    selectHotkey: view.settings.hotkeys.selectBox,
    repeatHotkey: view.settings.hotkeys.repeatBox,
    audioDevice: view.settings.audioDevice,
  };
}

/** The Device Token change the form asks for. Pasting wins over removing. */
export function tokenChange(values: FormValues): TokenChange {
  if (hasTokenText(values.token)) return { kind: "set", value: values.token.trim() };
  if (values.removeToken) return { kind: "clear" };
  return { kind: "keep" };
}

export type BuiltSave =
  | { ok: true; settings: SettingsInput; token: TokenChange }
  | { ok: false; issues: SettingsIssue[] };

/** What is saved now that decides whether the kept token may go with a new address. */
export interface SavedCredentials {
  serverUrl: string;
  hasToken: boolean;
}

/**
 * The save for these values, or every problem with them. An empty address is allowed. A token
 * saved for one server is not carried to another: moving the address while keeping it asks for
 * the token again (Rust refuses the same, so this is only the quicker answer).
 */
export function buildSave(values: FormValues, saved: SavedCredentials): BuiltSave {
  const issues: SettingsIssue[] = [];
  let serverUrl = "";
  if (values.serverUrl.trim() !== "") {
    const check = checkServerUrl(values.serverUrl);
    if (check.ok) serverUrl = check.url;
    else issues.push({ field: "serverUrl", reason: check.problem });
  }
  issues.push(...checkHotkeys(values.selectHotkey, values.repeatHotkey));
  if (
    serverUrl !== "" &&
    saved.hasToken &&
    saved.serverUrl !== "" &&
    serverUrl !== saved.serverUrl &&
    tokenChange(values).kind === "keep"
  ) {
    issues.push({ field: "tokenNeeded" });
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    settings: {
      serverUrl,
      interfaceLanguage: values.interfaceLanguage,
      hotkeys: { selectBox: values.selectHotkey, repeatBox: values.repeatHotkey },
      audioDevice: values.audioDevice,
    },
    token: tokenChange(values),
  };
}

/** The problems found, by the field each belongs next to. */
export interface FieldErrors {
  token?: StringKey;
  serverUrl?: StringKey;
  selectHotkey?: StringKey;
  repeatHotkey?: StringKey;
}

const URL_ISSUE_KEYS: Record<UrlIssue, StringKey> = {
  notHttp: "scanner.serverNotHttp",
  noHost: "scanner.serverNoHost",
  hasCredentials: "scanner.serverCredentials",
  hasQueryOrFragment: "scanner.serverExtra",
};

function hotkeyIssueKey(issue: HotkeyIssue): StringKey {
  switch (issue) {
    case "empty":
      return "scanner.hotkeyEmpty";
    case "needsModifier":
      return "scanner.hotkeyNeedsModifier";
    default:
      return "scanner.hotkeyInvalid";
  }
}

export function fieldErrors(issues: readonly SettingsIssue[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    switch (issue.field) {
      case "serverUrl":
        errors.serverUrl = URL_ISSUE_KEYS[issue.reason];
        break;
      case "selectHotkey":
        errors.selectHotkey = hotkeyIssueKey(issue.reason);
        break;
      case "repeatHotkey":
        errors.repeatHotkey = hotkeyIssueKey(issue.reason);
        break;
      case "sameHotkeys":
        errors.repeatHotkey = "scanner.hotkeySame";
        break;
      case "tokenNeeded":
        errors.token = "scanner.tokenNeeded";
        break;
    }
  }
  return errors;
}

/** Which hotkeys Windows refused, as the sentences to show. */
export function refusedHotkeys(status: HotkeyStatus, values: Pick<FormValues, "selectHotkey" | "repeatHotkey">) {
  const refused: Array<{ field: "selectHotkey" | "repeatHotkey"; hotkey: string }> = [];
  if (status.selectBox !== null) refused.push({ field: "selectHotkey", hotkey: values.selectHotkey });
  if (status.repeatBox !== null) refused.push({ field: "repeatHotkey", hotkey: values.repeatHotkey });
  return refused;
}

export type TestPlan =
  | { ok: true; override: RequestOverride }
  | { ok: false; key: StringKey };

/**
 * What a connection test would use: the address and token as typed, or the saved token when
 * none was pasted. The saved token is only sent to the saved address: a different address
 * needs its own token pasted. Nothing is sent when the address or the token is missing.
 */
export function planTest(values: FormValues, saved: { serverUrl: string; hasToken: boolean }): TestPlan {
  const problem = serverUrlProblem(values.serverUrl);
  if (problem === "empty") return { ok: false, key: "scanner.testNeedServer" };
  if (problem !== null) return { ok: false, key: URL_ISSUE_KEYS[problem] };
  const pasted = hasTokenText(values.token);
  const check = checkServerUrl(values.serverUrl);
  if (!check.ok) return { ok: false, key: URL_ISSUE_KEYS[check.problem] };
  const savedUsable = saved.hasToken && !values.removeToken && check.url === saved.serverUrl;
  if (!pasted && !savedUsable) return { ok: false, key: "scanner.testNeedToken" };
  return { ok: true, override: { baseUrl: check.url, token: pasted ? values.token.trim() : undefined } };
}

/** The sentence for how a connection test ended, with the parameters it needs. */
export function testMessage(outcome: ConnectionOutcome): { key: StringKey; params?: TranslateParams } {
  switch (outcome.kind) {
    case "ok":
      return { key: "scanner.testOk" };
    case "notConfigured":
      return { key: "scanner.testNeedServer" };
    case "noToken":
      return { key: "scanner.testNeedToken" };
    case "tokenUnreadable":
      return { key: "scanner.tokenUnreadable", params: { message: outcome.message } };
    case "unauthorized":
      return { key: "scanner.testUnauthorized" };
    case "forbidden":
      return { key: "scanner.testForbidden" };
    case "unreachable":
      return { key: "scanner.testUnreachable" };
    case "notServer":
      return { key: "scanner.testNotServer", params: { status: outcome.status } };
    case "failed":
      return { key: "scanner.testFailed", params: { status: outcome.status } };
  }
}
