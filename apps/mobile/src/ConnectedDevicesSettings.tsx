import type { ApiClient, DeviceToken } from "@vjt/api-client";
import {
  DEVICE_NAME_MAX_LENGTH,
  deviceAbilityKeys,
  deviceDate,
  isValidDeviceName,
  useDeviceTokens,
  useT,
  type CreatedDeviceToken,
} from "@vjt/core";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Text, View } from "react-native";

import { Card } from "./components/ui/Card.tsx";
import { Field } from "./components/ui/Field.tsx";
import { LinkButton } from "./components/ui/LinkButton.tsx";
import { Row } from "./components/ui/Row.tsx";
import { T } from "./components/Text.tsx";
import { useSettingsScroll } from "./settingsScroll.tsx";
import { ActionButton } from "./stories-parts.tsx";
import { InlineError, Skeleton, SkeletonBar } from "./state/states.tsx";

/**
 * Connected devices (issue #151, ADR 0021), on the #50 hub: the Device Tokens
 * that let the Scanner and the MaruMori Companion into the account (Android only adds a Scanner).
 * Same rules as web: the list says what each device can do and when it was last
 * used, "Add Scanner" makes a token and shows its secret once, and Revoke cuts
 * a device off at once after a confirmation. The secret lives in
 * useDeviceTokens' state only: hiding it, revoking its token or leaving the
 * screen drops it, and nothing here writes it to storage.
 */
export function ConnectedDevicesSettings({ client }: { client: ApiClient }) {
  const devices = useDeviceTokens(client);
  const { state } = devices;
  const { tp } = useT();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<{ name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null);

  if (state.status === "loading") {
    return (
      <View className="gap-4">
        <SkeletonBar width="40%" height={24} />
        <Skeleton lines={2} />
        <SkeletonBar width="100%" height={96} />
      </View>
    );
  }
  if (state.status === "error") {
    return (
      <InlineError message={<T k="devices.loadFailed" params={{ message: state.message }} />} onRetry={devices.reload} />
    );
  }

  // The name starts as the translated default and is the Learner's once they type.
  const scannerName = name ?? tp("devices.defaultScannerName");

  const addScanner = async () => {
    if (busy || !isValidDeviceName(scannerName)) return;
    setBusy(true);
    setError(undefined);
    setNotice(null);
    const res = await devices.addScanner(scannerName);
    setBusy(false);
    if (res.ok) setName(null);
    else setError(res.message);
  };

  const revoke = async (token: DeviceToken) => {
    setConfirmingRevoke(null);
    setBusy(true);
    setError(undefined);
    setNotice(null);
    const res = await devices.revoke(token.id);
    setBusy(false);
    if (res.ok) setNotice({ name: token.name });
    else setError(res.message);
  };

  return (
    <View className="gap-4">
      {error ? <InlineError message={error} /> : null}
      {notice ? (
        <View accessibilityLiveRegion="polite">
          <T k="devices.revoked" params={{ name: notice.name }} className="text-body text-success" />
        </View>
      ) : null}
      {devices.created ? <NewToken key={devices.created.deviceToken.id} created={devices.created} onDone={devices.dismissCreated} /> : null}

      <T k="devices.listHeading" className="text-small font-semibold uppercase text-muted-foreground" />
      {state.tokens.length === 0 ? (
        <T k="devices.empty" className="text-body text-muted-foreground" />
      ) : (
        state.tokens.map((token) => (
          <Card key={token.id} padded={false}>
            <Row label={token.name} hint={<DeviceFacts token={token} />} last={false} />
            {confirmingRevoke === token.id ? (
              <>
                <View className="px-4 py-2">
                  <T k="devices.revokeWarning" params={{ name: token.name }} className="text-body text-foreground" />
                </View>
                <Row
                  label={<T k="devices.revokeConfirm" className="text-body text-destructive" />}
                  onPress={() => void revoke(token)}
                  last={false}
                />
                <Row
                  label={<T k="devices.revokeKeep" className="text-body text-foreground" />}
                  onPress={() => setConfirmingRevoke(null)}
                  last
                />
              </>
            ) : (
              <Row
                label={<T k="devices.revoke" params={{ name: token.name }} className="text-body text-destructive" />}
                onPress={() => setConfirmingRevoke(token.id)}
                last
              />
            )}
          </Card>
        ))
      )}

      <T k="devices.addHeading" className="text-small font-semibold uppercase text-muted-foreground" />
      {/* Only the Scanner is added here. The MaruMori Companion needs Tampermonkey, which Android
          does not run, so "Install Companion" is on the web app; its tokens still show in the list. */}
      <T k="devices.scannerNote" className="text-small text-muted-foreground" />
      <Field
        label={<T k="devices.nameLabel" className="text-small text-muted-foreground" />}
        value={scannerName}
        onChangeText={setName}
        onSubmit={() => void addScanner()}
        maxLength={DEVICE_NAME_MAX_LENGTH}
        disabled={busy}
      />
      <T k="devices.nameHint" className="text-small text-muted-foreground" />
      <ActionButton
        label={
          busy ? (
            <T k="devices.adding" className="text-body font-semibold text-primary-foreground" />
          ) : (
            <T k="devices.addScanner" className="text-body font-semibold text-primary-foreground" />
          )
        }
        onPress={() => void addScanner()}
        filled
        disabled={busy || !isValidDeviceName(scannerName)}
      />
    </View>
  );
}

/** What a device can do, then when it was made and last used. */
function DeviceFacts({ token }: { token: DeviceToken }) {
  const { language } = useT();
  return (
    <View className="gap-0.5">
      <T k="devices.canDo" className="text-small text-muted-foreground" />
      {deviceAbilityKeys(token.scopes).map((key) => (
        <T key={key} k={key} className="text-small text-muted-foreground" />
      ))}
      <T k="devices.created" params={{ date: deviceDate(token.createdAt, language) }} className="text-small text-muted-foreground" />
      {token.lastUsedAt === null ? (
        <T k="devices.lastUsedNever" className="text-small text-muted-foreground" />
      ) : (
        <T k="devices.lastUsed" params={{ date: deviceDate(token.lastUsedAt, language) }} className="text-small text-muted-foreground" />
      )}
    </View>
  );
}

/**
 * The secret of a token just made, with how to use it. The token is selectable
 * text as well as copyable by the button, and it stays until the Learner says
 * they are done.
 */
function NewToken({ created, onDone }: { created: CreatedDeviceToken; onDone: () => void }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const { tp } = useT();
  const scroll = useSettingsScroll();
  // The panel appears at the top while the Learner pressed a button at the bottom:
  // bring them to it, and tell a screen reader (web moves focus to the heading).
  useEffect(() => {
    scroll?.scrollToTop();
    try {
      AccessibilityInfo.announceForAccessibility(tp("devices.tokenHeading", { name: created.deviceToken.name }));
    } catch {
      // An announcement is an enhancement; a host without it must not break the panel.
    }
    // Once per token: the panel is keyed by it, so this runs when the panel appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copyToken = async () => {
    try {
      await Clipboard.setStringAsync(created.token);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <Card>
      <T k="devices.tokenHeading" params={{ name: created.deviceToken.name }} className="text-body font-semibold text-foreground" accessibilityRole="header" />
      <T k="devices.tokenOnce" className="text-body font-semibold text-foreground" />
      <T k="devices.tokenWhere" className="text-small text-muted-foreground" />
      <T k="devices.tokenLabel" className="text-small text-muted-foreground" />
      <Text selectable accessibilityLabel={created.token} className="rounded-lg border border-input bg-background p-3 font-mono text-small text-foreground">
        {created.token}
      </Text>
      <ActionButton label={<T k="devices.copy" className="text-body font-semibold text-foreground" />} onPress={() => void copyToken()} />
      {copy === "copied" ? (
        <View accessibilityLiveRegion="polite">
          <T k="devices.copied" className="text-small text-success" />
        </View>
      ) : null}
      {copy === "failed" ? (
        <View accessibilityRole="alert" role="alert">
          <T k="devices.copyFailed" className="text-small text-destructive" />
        </View>
      ) : null}
      <LinkButton label={<T k="devices.tokenHide" className="text-body text-primary" />} onPress={onDone} />
    </Card>
  );
}
