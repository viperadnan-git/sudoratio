import type { Torrent } from "@/lib/types";

/** Under this, a running torrent has barely started, so a low ratio says nothing yet. */
const MIN_RATIO = 0.1;

export type RatioStanding = "good" | "early" | "low" | "stopped";

/** How a torrent's ratio (uploaded / size) stands against giving back one full copy. */
export function ratioStanding(
  t: Pick<Torrent, "state" | "uploaded" | "size">,
): RatioStanding {
  const ratio = t.size ? (t.uploaded ?? 0) / t.size : 0;
  if (ratio >= 1) return "good";
  if (t.state === "stopped") return "stopped";
  if (t.state === "downloading" || ratio < MIN_RATIO) return "early";
  return "low";
}
