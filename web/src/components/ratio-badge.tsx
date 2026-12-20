import { Badge } from "@/components/ui/badge";
import { fmtRatio } from "@/lib/format";
import { ratioStanding } from "@/lib/ratio";
import type { Torrent } from "@/lib/types";

const STANDING = {
  good: {
    variant: "success",
    label: "1 or above",
  },
  early: {
    variant: "secondary",
    label: "Too early to count",
  },
  low: { variant: "destructive", label: "Below 1" },
  stopped: { variant: "warn", label: "Stopped below 1" },
} as const;

/** Ratio graded by standing. `explain` shows the reason instead of the number. */
export function RatioBadge({
  t,
  explain = false,
}: {
  t: Torrent;
  explain?: boolean;
}) {
  const { variant, label } = STANDING[ratioStanding(t)];
  return (
    <Badge variant={variant} title={label} className="tabular-nums">
      {explain ? (
        label
      ) : (
        <>
          <span className="sr-only">{label}: </span>
          {fmtRatio(t.uploaded, t.size)}
        </>
      )}
    </Badge>
  );
}
