// The Learner's MaruMori Study Lists for the picker's list chooser. They are fetched when the
// picker first needs them and kept for the Scanner's session (the picker window lives as long
// as the Scanner; each capture makes a new editor), and fetched again on request. A Learner
// with no MaruMori key (409) is asked again with each capture, as that is cheap and they may
// have connected since.

import type { MaruMoriStudyList } from "@vjt/api-client";
import { useCallback, useRef, useState } from "react";

import type { ScannerApi } from "../api/scannerApi.ts";

export type StudyListsState =
  /** Not asked yet: nothing is shown. */
  | { status: "idle" }
  | { status: "ready"; lists: MaruMoriStudyList[] }
  /** The Learner has no MaruMori key: the option is hidden entirely. */
  | { status: "notConnected" }
  /** A key is stored but cannot be read: one quiet line says to enter it again in Settings. */
  | { status: "keyUnreadable" }
  /** MaruMori refused the key: one quiet line says to check it in Settings. */
  | { status: "refused" }
  /** The lists could not be read: one quiet line, with a retry. */
  | { status: "failed" };

export interface StudyListsModel {
  state: StudyListsState;
  /** A fetch is under way. The lists shown meanwhile are the ones from before. */
  loading: boolean;
  /** Fetches the lists unless they are already known. */
  ensure(): void;
  /** Fetches the lists again. Resolves to what was found; `null` when a newer fetch took over. */
  refresh(): Promise<StudyListsState | null>;
}

const IDLE: StudyListsState = { status: "idle" };

export function useStudyLists(api: ScannerApi): StudyListsModel {
  const [state, setState] = useState<StudyListsState>(IDLE);
  const [loading, setLoading] = useState(false);
  // What `ensure` needs to know without waiting for a render, and which fetch is the latest.
  const known = useRef<StudyListsState["status"]>("idle");
  const inFlight = useRef(false);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    inFlight.current = true;
    setLoading(true);
    const outcome = await api.listStudyLists();
    if (mine !== latest.current) return null;
    inFlight.current = false;
    setLoading(false);
    const next: StudyListsState =
      outcome.kind === "ok"
        ? { status: "ready", lists: outcome.lists }
        : outcome.kind === "failed"
          ? { status: "failed" }
          : { status: outcome.kind };
    known.current = next.status;
    setState(next);
    return next;
  }, [api]);

  const ensure = useCallback(() => {
    if (inFlight.current || known.current === "ready") return;
    void refresh();
  }, [refresh]);

  return { state, loading, ensure, refresh };
}
