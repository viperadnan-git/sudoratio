import { Clock } from "lucide-react";

import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/use-now";
import { fmtDuration, isActive } from "@/lib/format";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

const SOON_MS = 60_000;

/** When the next announce is due in Unix ms, or Infinity if none is scheduled. */
function nextAnnounceMs(t: Torrent): number {
  if (!isActive(t)) return Infinity;
  if (!t.last_announced_at || !t.announce_interval) return Infinity;
  return t.last_announced_at + t.announce_interval * 1000;
}

/** Countdown that turns into a solid pill in the last minute. `bar` adds the share of the interval gone. */
export function NextAnnounce({
  t,
  bar = false,
  className,
}: {
  t: Torrent;
  bar?: boolean;
  className?: string;
}) {
  const due = nextAnnounceMs(t);
  if (!Number.isFinite(due)) {
    return bar ? <span className="text-muted-foreground">—</span> : null;
  }
  return (
    <Countdown
      due={due}
      interval={bar ? t.announce_interval : null}
      className={className}
    />
  );
}

/** Separate, so only torrents with a scheduled announce tick every second. */
function Countdown({
  due,
  interval,
  className,
}: {
  due: number;
  /** Seconds. Set to show the bar. */
  interval?: number | null;
  className?: string;
}) {
  const left = due - useNow();
  const soon = left <= SOON_MS;
  return (
    <span
      className={cn("inline-flex flex-col items-end gap-1.5", className)}
      title="Next announce"
    >
      <span
        className={cn(
          "-mx-2 inline-flex items-center gap-1 rounded-full px-2 tabular-nums",
          soon && "bg-primary font-semibold text-primary-foreground",
        )}
      >
        <Clock
          aria-label="Next announce"
          className={cn("size-3.5", !soon && "text-muted-foreground")}
        />
        {/* Fixed width: the icon stays put while digits come and go. */}
        <span className="min-w-12 text-right">
          {left <= 0 ? "Now" : fmtDuration(left / 1000)}
        </span>
      </span>
      {interval && (
        <Progress
          aria-hidden="true"
          className="h-1.5 w-16"
          value={Math.min(100, Math.max(0, 100 - left / (interval * 10)))}
          indicatorClassName="bg-foreground/70"
        />
      )}
    </span>
  );
}
