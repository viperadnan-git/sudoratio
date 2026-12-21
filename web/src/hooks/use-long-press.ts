import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";

const HOLD_MS = 450;
/** A finger drifts this far while holding still. */
const SLOP_PX = 10;

/** Handlers that call `onHold` after a touch is held in place. Scrolling cancels it. */
export function useLongPress(onHold: () => void, enabled = true) {
  const press = useRef({ timer: 0, x: 0, y: 0, held: false });
  const cancel = () => clearTimeout(press.current.timer);
  useEffect(() => () => clearTimeout(press.current.timer), []);
  return {
    onPointerDown: (e: PointerEvent) => {
      cancel();
      press.current.held = false;
      if (!enabled || e.pointerType !== "touch" || !e.isPrimary) return;
      // React also bubbles events from menus and dialogs portalled out of the row.
      if (!e.currentTarget.contains(e.target as Node)) return;
      press.current.x = e.clientX;
      press.current.y = e.clientY;
      press.current.timer = window.setTimeout(() => {
        press.current.held = true;
        navigator.vibrate?.(10);
        onHold();
      }, HOLD_MS);
    },
    onPointerMove: (e: PointerEvent) => {
      const { x, y } = press.current;
      if (Math.hypot(e.clientX - x, e.clientY - y) > SLOP_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Lifting the finger also clicks, which would undo the hold.
    onClickCapture: (e: MouseEvent) => {
      if (!press.current.held) return;
      press.current.held = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
