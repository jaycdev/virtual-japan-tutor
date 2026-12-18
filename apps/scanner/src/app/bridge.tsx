import { createContext, useContext, useMemo, type ReactNode } from "react";

import { createCommands, tauriBridge, type Bridge, type Commands } from "../ipc/bridge.ts";

interface BridgeContextValue {
  bridge: Bridge;
  commands: Commands;
}

const BridgeContext = createContext<BridgeContextValue | null>(null);

/** Gives the windows their line to Rust. Tests pass a fake bridge; the app passes none. */
export function BridgeProvider({ bridge = tauriBridge, children }: { bridge?: Bridge; children: ReactNode }) {
  const value = useMemo(() => ({ bridge, commands: createCommands(bridge.invoke) }), [bridge]);
  return <BridgeContext.Provider value={value}>{children}</BridgeContext.Provider>;
}

export function useBridge(): BridgeContextValue {
  const value = useContext(BridgeContext);
  if (!value) throw new Error("useBridge needs a BridgeProvider above it");
  return value;
}
