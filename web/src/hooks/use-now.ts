import { useSyncExternalStore } from "react";

// One timer for every countdown on the page.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let now = 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    for (const l of listeners) l();
  }, 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

function read() {
  // Idle clock: whole seconds, so renders before the first tick agree.
  if (!timer) now = Math.floor(Date.now() / 1000) * 1000;
  return now;
}

/** Current time in Unix ms, updated every second. Use it in the smallest component that needs it. */
export const useNow = () => useSyncExternalStore(subscribe, read);
