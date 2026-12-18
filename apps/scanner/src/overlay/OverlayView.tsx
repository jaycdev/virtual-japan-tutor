import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

import { useBridge } from "../app/bridge.tsx";
import { T } from "../components/Text.tsx";
import { EVENTS } from "../ipc/bridge.ts";
import type { CssBox } from "../ipc/types.ts";
import { boxFromDrag, isUsableBox, type Point } from "./box.ts";

interface Drag {
  start: Point;
  box: CssBox;
}

/**
 * The full-screen, see-through window the Learner drags a box on. The dim around the box is the
 * box's own huge shadow, so the picked area stays clear. Esc, or a right click, cancels.
 */
export function OverlayView() {
  const { bridge, commands } = useBridge();
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);

  const update = useCallback((next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  const cancel = useCallback(() => {
    update(null);
    void commands.overlayCancel();
  }, [commands, update]);

  // The window is shown again for each capture: start from nothing each time.
  useEffect(() => {
    const stop = bridge.listen(EVENTS.overlayOpen, () => update(null));
    return () => {
      void stop.then((fn) => fn());
    };
  }, [bridge, update]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancel]);

  const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = { x: event.clientX, y: event.clientY };
    update({ start, box: boxFromDrag(start, start, viewport()) });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current) return;
    update({ start: current.start, box: boxFromDrag(current.start, { x: event.clientX, y: event.clientY }, viewport()) });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current) return;
    const box = boxFromDrag(current.start, { x: event.clientX, y: event.clientY }, viewport());
    update(null);
    // A click without a drag draws nothing; the overlay stays up for another try.
    if (isUsableBox(box)) void commands.overlayCommit(box, viewport());
  };

  return (
    <div
      data-testid="overlay"
      className="fixed inset-0 cursor-crosshair select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => update(null)}
      onContextMenu={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      {drag ? (
        <div
          data-testid="overlay-box"
          className="absolute border-2 border-primary shadow-[0_0_0_100vmax_color-mix(in_oklab,var(--foreground)_45%,transparent)]"
          style={{ left: drag.box.x, top: drag.box.y, width: drag.box.width, height: drag.box.height }}
        />
      ) : (
        <div className="absolute inset-0 bg-foreground/45" />
      )}
      {drag ? null : (
        <p className="pointer-events-none absolute left-1/2 top-6 -translate-x-1/2 rounded-md bg-card px-4 py-2 text-body text-card-foreground">
          <T k="scanner.overlayHint" />
        </p>
      )}
    </div>
  );
}
