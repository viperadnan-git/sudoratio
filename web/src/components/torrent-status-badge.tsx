import {
  ArrowDown,
  ArrowUp,
  Clock,
  type LucideIcon,
  Pause,
  TriangleAlert,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

type Tone = "success" | "signal" | "secondary" | "warn" | "destructive";

export function TorrentStatusBadge({ t }: { t: Torrent }) {
  const { tone, label } = describe(t);
  return (
    <Badge variant="outline">
      <span
        aria-hidden="true"
        className={cn("size-2 rounded-full", DOT[tone])}
      />
      {label}
    </Badge>
  );
}

const DOT: Record<Tone, string> = {
  success: "bg-success",
  signal: "bg-signal",
  secondary: "bg-muted-foreground",
  warn: "bg-warn",
  destructive: "bg-destructive",
};

const TILE: Record<Tone, string> = {
  success: "text-success",
  signal: "text-signal",
  secondary: "text-muted-foreground",
  warn: "text-warn",
  destructive: "text-destructive",
};

/** Icon tile that leads a torrent row. Decorative: always sits beside the status text. */
export function TorrentStatusIcon({ t }: { t: Torrent }) {
  const { tone, Icon } = describe(t);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "raised grid size-10 shrink-0 place-items-center rounded-xl",
        TILE[tone],
      )}
    >
      <Icon className="size-4.5" strokeWidth={2.25} />
    </span>
  );
}

export function describe(t: Torrent): {
  tone: Tone;
  label: string;
  Icon: LucideIcon;
} {
  switch (t.state) {
    case "downloading":
      return { tone: "signal", label: "Downloading", Icon: ArrowDown };
    case "seeding":
      return { tone: "success", label: "Seeding", Icon: ArrowUp };
    case "queued":
      return {
        tone: "secondary",
        label: `Queued, ${t.queue_position + 1}`,
        Icon: Clock,
      };
    case "stopped":
      return stoppedDescription(t);
  }
}

function stoppedDescription(t: Torrent) {
  switch (t.reason) {
    case "upload_ratio":
      return { tone: "warn", label: "Ratio reached", Icon: Pause } as const;
    case "no_leechers":
      return { tone: "warn", label: "No leechers", Icon: Pause } as const;
    case "tiny_swarm":
      return { tone: "warn", label: "Few seeders", Icon: Pause } as const;
    case "tracker_failed":
      return {
        tone: "destructive",
        label: "Tracker failed",
        Icon: TriangleAlert,
      } as const;
    default:
      return { tone: "secondary", label: "Paused", Icon: Pause } as const;
  }
}
