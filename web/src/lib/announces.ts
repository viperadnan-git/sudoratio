import type { AnnounceTrace } from "@/lib/types";

/**
 * For each announce, newest first, the successful one before it. A failed announce never
 * reached the tracker's totals, so it is no starting point.
 */
export function previousSuccesses(
  items: AnnounceTrace[],
): (AnnounceTrace | undefined)[] {
  let last: AnnounceTrace | undefined;
  return items
    .slice()
    .reverse()
    .map((a) => {
      const previous = last;
      if (a.success) last = a;
      return previous;
    })
    .reverse();
}

/** Bytes and average speed since `prev`. Null where there is nothing to compare. */
export function sinceLast(
  a: AnnounceTrace,
  prev: AnnounceTrace | undefined,
  key: "uploaded" | "downloaded" | "left",
): { bytes: number | null; speed: number | null } {
  // Totals start from zero with every `started`.
  if (!prev || a.event === "started") return { bytes: null, speed: null };
  const bytes = a.request.params[key] - prev.request.params[key];
  const seconds = (a.announced_at - prev.announced_at) / 1000;
  // Totals can be edited down and clocks set back; neither gives a speed.
  const speed = bytes >= 0 && seconds > 0 ? bytes / seconds : null;
  return { bytes, speed };
}
