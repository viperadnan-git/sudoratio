// Speeds seen by this browser tab, fed by the presets poll. Survives reloads, not the tab.

import type { Preset } from "@/lib/types";

const STORAGE_KEY = "sudoratio.speeds";
const WINDOW_MS = 60 * 60 * 1000;
/** Background tabs stop polling; past this the chart shows a gap instead of a made-up line. */
const GAP_MS = 30_000;

/** Time, then [upload, download] in bytes per second by preset id. */
type Sample = { at: number; speeds: Record<string, [number, number]> };

export interface SpeedPoint {
  at: number;
  /** Null marks a gap in the recording. */
  value: number | null;
}

let samples: Sample[] = load();

function load(): Sample[] {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function recordSpeeds(presets: Preset[], at = Date.now()) {
  samples = samples.filter((s) => s.at > at - WINDOW_MS && s.at < at);
  samples.push({
    at,
    speeds: Object.fromEntries(
      presets.map((p) => [
        p.id,
        [p.rollup.upload_speed_bps, p.rollup.download_speed_bps],
      ]),
    ),
  });
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(samples));
  } catch {
    // Storage full or blocked: the in-memory copy still works.
  }
}

/** Oldest first. `presetId` "all" sums every preset. */
export function speedPoints(
  presetId: string,
  direction: "upload" | "download",
): SpeedPoint[] {
  const i = direction === "upload" ? 0 : 1;
  const points: SpeedPoint[] = [];
  let last = 0;
  for (const { at, speeds } of samples) {
    const value =
      presetId === "all"
        ? Object.values(speeds).reduce((sum, s) => sum + s[i], 0)
        : speeds[presetId]?.[i];
    if (value === undefined) continue;
    if (last && at - last > GAP_MS) points.push({ at: last + 1, value: null });
    points.push({ at, value });
    last = at;
  }
  return points;
}
