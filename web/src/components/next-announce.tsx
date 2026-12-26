import { Clock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useNow } from "@/hooks/use-now";
import { fmtDuration } from "@/lib/format";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

const SOON_MS = 60_000;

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
  const due = t.next_announce_at;
  if (!due) {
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
      <Badge
        variant={soon ? "default" : "ghost"}
        className="-mx-2 h-auto gap-1 px-2 text-[length:inherit] tabular-nums"
      >
        <Clock
          aria-label="Next announce"
          className={cn(!soon && "text-muted-foreground")}
        />
        {left <= 0 ? "Now" : fmtDuration(left / 1000)}
      </Badge>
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
