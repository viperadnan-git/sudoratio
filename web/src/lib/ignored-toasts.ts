// Toasts the user has closed for a day. One storage key holds one expiry time per toast, and
// anything expired or unknown is dropped, so it can't outgrow the list below.

import { useSyncExternalStore } from "react";

/** Never reuse a removed id for something else. */
const IGNORABLE: readonly string[] = ["trackers", "disk", "update"];
type Ignored = Partial<Record<string, number>>;

const STORAGE_KEY = "sudoratio.toasts.ignored";
export const IGNORE_MS = 24 * 60 * 60 * 1000;

/** What is still ignored, as toast id → Unix ms at which it may show again. */
export function parseIgnored(raw: string | null, now: number): Ignored {
  let stored: unknown;
  try {
    stored = JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
  const kept: Ignored = {};
  for (const id of IGNORABLE) {
    const until = (stored as Record<string, unknown> | null)?.[id];
    // Much further away than an ignore lasts: saved by a wrong clock. Not exact, as `useNow` lags.
    if (typeof until === "number" && until > now && until < now + 2 * IGNORE_MS)
      kept[id] = until;
  }
  return kept;
}

const listeners = new Set<() => void>();
let raw: string | null = null;
try {
  raw = localStorage.getItem(STORAGE_KEY);
} catch {
  /* storage unavailable: ignoring lasts until the page closes */
}

function update(next: string | null) {
  raw = next;
  for (const l of listeners) l();
}

function onStorage(e: StorageEvent) {
  // A null key means everything was cleared.
  if (e.key === STORAGE_KEY || e.key === null) update(e.newValue);
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

export function useIgnored(now: number): Ignored {
  return parseIgnored(
    useSyncExternalStore(subscribe, () => raw),
    now,
  );
}

export function ignoreToast(id: string) {
  if (!IGNORABLE.includes(id)) return;
  const now = Date.now();
  const next = JSON.stringify({
    ...parseIgnored(raw, now),
    [id]: now + IGNORE_MS,
  });
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* noop */
  }
  update(next);
}
