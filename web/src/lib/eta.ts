import { fmtDuration } from "@/lib/format";
import type { Torrent } from "@/lib/types";

/**
 * Seconds at the current speed until a download completes or a seeding torrent reaches
 * its ratio target. Infinity when stalled, 0 when reached, null when neither applies.
 */
export function secondsLeft(t: Torrent, ratioTarget: number): number | null {
  const size = t.size ?? 0;
  let bytes: number;
  if (t.state === "downloading") bytes = t.left ?? 0;
  else if (t.state === "seeding" && ratioTarget > 0 && size > 0)
    bytes = ratioTarget * size - (t.uploaded ?? 0);
  else return null;
  const speed = t.state === "downloading" ? t.download_speed : t.upload_speed;
  return bytes <= 0 ? 0 : speed ? bytes / speed : Infinity;
}

export const fmtEta = (seconds: number | null) =>
  seconds === null ? "—" : seconds === Infinity ? "∞" : fmtDuration(seconds);
