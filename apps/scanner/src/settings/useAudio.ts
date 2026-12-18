import { useEffect, useState } from "react";

import { useBridge } from "../app/bridge.tsx";
import { EVENTS } from "../ipc/bridge.ts";
import type { AudioDevice, AudioState } from "../ipc/types.ts";

/** The audio buffer's state, kept fresh as the recorder finds or loses a device or is paused. */
export function useAudioState(): AudioState | null {
  const { bridge, commands } = useBridge();
  const [state, setState] = useState<AudioState | null>(null);
  useEffect(() => {
    let live = true;
    commands
      .getAudioState()
      .then((initial) => {
        // An event that came first is newer than this answer.
        if (live && initial) setState((current) => current ?? initial);
      })
      .catch(() => undefined);
    const unlisten = bridge.listen<AudioState>(EVENTS.audioState, (next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
      void unlisten.then((stop) => stop());
    };
  }, [bridge, commands]);
  return state;
}

/** The output devices that can be recorded, read once when the window opens. */
export function useAudioDevices(): AudioDevice[] {
  const { commands } = useBridge();
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  useEffect(() => {
    let live = true;
    commands
      .listAudioDevices()
      .then((found) => {
        if (live && Array.isArray(found)) setDevices(found);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [commands]);
  return devices;
}
