// Connected devices (issue #151, ADR 0021): the Device Tokens that let the
// Scanner and the MaruMori Companion into the account. The list shows what each
// can do and when it was last used, "Add Scanner" and "Install Companion" make a
// token and show its secret once, and Revoke cuts a device off at once. The secret lives
// in useDeviceTokens' state only: dismissing it, revoking its token or leaving
// the page drops it, and nothing here writes it to storage.
import type { DeviceToken } from "@vjt/api-client";
import {
  COMPANION_ORIGIN_HEADER,
  DEVICE_NAME_MAX_LENGTH,
  companionScriptUrl,
  companionWouldBeInsecure,
  deviceAbilityKeys,
  deviceDate,
  isCompanionToken,
  isValidDeviceName,
  useDeviceTokens,
  useT,
  type CreatedDeviceToken,
} from "@vjt/core";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { T } from "@/components/Text";
import { ErrorState, SkeletonLines } from "../../components/states.tsx";
import { useSession } from "../../session/session.tsx";
import { Note, SaveStatus, SectionBody, Subheading, TextField, type SaveState } from "../parts.tsx";

export function ConnectedDevicesSection() {
  const { client } = useSession();
  const { tp, language } = useT();
  const devices = useDeviceTokens(client);
  const [name, setName] = useState<string | null>(null);
  const [companionName, setCompanionName] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [confirmingRevoke, setConfirmingRevoke] = useState<string | null>(null);

  if (devices.state.status === "loading") return <SkeletonLines lines={3} />;
  if (devices.state.status === "error") {
    return (
      <ErrorState message={<T k="devices.loadFailed" params={{ message: devices.state.message }} />} onRetry={devices.reload} />
    );
  }

  const { tokens } = devices.state;
  const busy = save.kind === "saving";
  // The name starts as the translated default and is the Learner's once they type.
  const scannerName = name ?? tp("devices.defaultScannerName");
  const companionDeviceName = companionName ?? tp("devices.defaultCompanionName");

  const addScanner = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !isValidDeviceName(scannerName)) return;
    setSave({ kind: "saving" });
    const res = await devices.addScanner(scannerName);
    setSave(res.ok ? { kind: "idle" } : { kind: "error", message: res.message });
    if (res.ok) setName(null);
  };

  const installCompanion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !isValidDeviceName(companionDeviceName)) return;
    setSave({ kind: "saving" });
    const res = await devices.addCompanion(companionDeviceName);
    setSave(res.ok ? { kind: "idle" } : { kind: "error", message: res.message });
    if (res.ok) setCompanionName(null);
  };

  const revoke = async (token: DeviceToken) => {
    setConfirmingRevoke(null);
    setSave({ kind: "saving" });
    const res = await devices.revoke(token.id);
    setSave(
      res.ok
        ? { kind: "saved", message: <T k="devices.revoked" params={{ name: token.name }} /> }
        : { kind: "error", message: res.message },
    );
  };

  return (
    <SectionBody>
      {devices.created ? <NewToken key={devices.created.deviceToken.id} created={devices.created} onDone={devices.dismissCreated} /> : null}

      <div className="flex flex-col gap-3">
        <Subheading>
          <T k="devices.listHeading" />
        </Subheading>
        {tokens.length === 0 ? (
          <p className="text-body text-muted-foreground">
            <T k="devices.emptyWeb" />
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {tokens.map((token) => (
              <li key={token.id} className="flex flex-col gap-3 p-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-body font-medium text-foreground">{token.name}</span>
                  <span className="text-small text-muted-foreground">
                    <T k="devices.canDo" />{" "}
                    {deviceAbilityKeys(token.scopes).map((key, i) => (
                      <Fragment key={key}>
                        {i > 0 ? <T k="devices.scopeSeparator" /> : null}
                        <T k={key} />
                      </Fragment>
                    ))}
                  </span>
                  <span className="text-small text-muted-foreground">
                    <T k="devices.created" params={{ date: deviceDate(token.createdAt, language) }} />
                    {" · "}
                    {token.lastUsedAt === null ? (
                      <T k="devices.lastUsedNever" />
                    ) : (
                      <T k="devices.lastUsed" params={{ date: deviceDate(token.lastUsedAt, language) }} />
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {confirmingRevoke === token.id ? (
                    <>
                      <p className="basis-full text-small text-foreground">
                        <T k="devices.revokeWarning" params={{ name: token.name }} />
                      </p>
                      <Button type="button" variant="destructive" disabled={busy} onClick={() => void revoke(token)}>
                        <T k="devices.revokeConfirm" />
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setConfirmingRevoke(null)}>
                        <T k="devices.revokeKeep" />
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-destructive"
                      disabled={busy}
                      onClick={() => setConfirmingRevoke(token.id)}
                    >
                      <T k="devices.revoke" params={{ name: token.name }} />
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-4">
        <Subheading>
          <T k="devices.addHeading" />
        </Subheading>
        {/* One form per kind of device. */}
        <form className="flex flex-col gap-4" onSubmit={(event) => void addScanner(event)} noValidate>
          <Note>
            <T k="devices.scannerNote" />
          </Note>
          <TextField
            id="device-name"
            label={<T k="devices.nameLabel" />}
            hint={<T k="devices.nameHint" />}
            autoComplete="off"
            maxLength={DEVICE_NAME_MAX_LENGTH}
            value={scannerName}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          <div>
            <Button type="submit" disabled={busy || !isValidDeviceName(scannerName)}>
              {busy ? <T k="devices.adding" /> : <T k="devices.addScanner" />}
            </Button>
          </div>
        </form>
        <form className="flex flex-col gap-4" onSubmit={(event) => void installCompanion(event)} noValidate>
          <Note>
            <T k="devices.companionNote" />
          </Note>
          <TextField
            id="companion-name"
            label={<T k="devices.companionNameLabel" />}
            hint={<T k="devices.nameHint" />}
            autoComplete="off"
            maxLength={DEVICE_NAME_MAX_LENGTH}
            value={companionDeviceName}
            disabled={busy}
            onChange={(event) => setCompanionName(event.target.value)}
          />
          <div>
            <Button type="submit" disabled={busy || !isValidDeviceName(companionDeviceName)}>
              {busy ? <T k="devices.adding" /> : <T k="devices.installCompanion" />}
            </Button>
          </div>
        </form>
      </div>

      <SaveStatus state={save} />
    </SectionBody>
  );
}

/**
 * The origin the server would write into the Companion script for the install link (which carries
 * this page's origin as a hint), when it is one the Companion refuses (http, while this page is
 * https and the server could not take the hint, as a proxy that rewrites the Host cannot). Null until known, and
 * whenever the server cannot be asked: the Companion itself says the same in its panel.
 */
function useInsecureCompanionOrigin(enabled: boolean): string | null {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch(companionScriptUrl(window.location.origin), { method: "HEAD", signal: controller.signal });
        const served = res.headers.get(COMPANION_ORIGIN_HEADER);
        if (companionWouldBeInsecure(window.location.protocol, served)) setOrigin(served);
      } catch {
        // Not being able to ask is not a reason to alarm the Learner.
      }
    })();
    return () => controller.abort();
  }, [enabled]);
  return origin;
}

/**
 * The secret of a token just made, with how to use it. It is shown in a read-only
 * field so it can be selected as well as copied, and it stays until the Learner
 * says they are done.
 */
function NewToken({ created, onDone }: { created: CreatedDeviceToken; onDone: () => void }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  // The panel appears where the Learner's click was not: bring them to it.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const forCompanion = isCompanionToken(created.deviceToken.scopes);
  const insecureOrigin = useInsecureCompanionOrigin(forCompanion);
  useEffect(() => headingRef.current?.focus(), []);

  const copyToken = async () => {
    try {
      await navigator.clipboard.writeText(created.token);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <section aria-labelledby="new-token-heading" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id="new-token-heading" ref={headingRef} tabIndex={-1} className="text-title-sm font-semibold text-foreground focus:outline-none">
        <T k="devices.tokenHeading" params={{ name: created.deviceToken.name }} />
      </h2>
      <p className="text-body font-medium text-foreground">
        <T k="devices.tokenOnce" />
      </p>
      <Note>
        <T k={forCompanion ? "devices.tokenWhereCompanion" : "devices.tokenWhere"} />
      </Note>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-token">
          <T k="devices.tokenLabel" />
        </Label>
        <Input
          id="new-token"
          readOnly
          value={created.token}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={() => void copyToken()}>
          <T k="devices.copy" />
        </Button>
        <Button type="button" onClick={onDone}>
          <T k="devices.tokenHide" />
        </Button>
        {copy === "copied" ? (
          <p role="status" className="text-small text-success">
            <T k="devices.copied" />
          </p>
        ) : null}
        {copy === "failed" ? (
          <p role="alert" className="text-small text-destructive">
            <T k="devices.copyFailed" />
          </p>
        ) : null}
      </div>
      {insecureOrigin ? (
        <p role="alert" className="text-small text-destructive">
          <T k="devices.companionInsecureOrigin" params={{ origin: insecureOrigin }} />
        </p>
      ) : null}
      {forCompanion ? (
        <div className="flex flex-col gap-1">
          {/* The server this page came from serves the script, with its own address written in; the
              page's origin rides along so a TLS proxy that hides https cannot make it http. */}
          <a
            href={companionScriptUrl(window.location.origin)}
            className="text-body font-medium text-primary underline underline-offset-4"
          >
            <T k="devices.companionInstallLink" />
          </a>
          <p className="text-small text-muted-foreground">
            <T k="devices.companionInstallNote" />
          </p>
        </div>
      ) : null}
    </section>
  );
}
