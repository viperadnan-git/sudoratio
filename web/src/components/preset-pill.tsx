// Inline preset name with its colour. Used in torrent rows.

import { cn } from "@/lib/utils";

export function PresetPill({
  color,
  name,
  className,
}: {
  color: string;
  name: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full"
        style={{ background: color }}
      />
      <span className="max-w-[18ch] min-w-0 truncate">{name}</span>
    </span>
  );
}
