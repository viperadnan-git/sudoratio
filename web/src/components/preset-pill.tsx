import { PresetDot } from "@/components/preset-chip";
import { cn } from "@/lib/utils";

/** Inline preset name with its colour. Empty until the preset is known. */
export function PresetPill({
  color,
  name,
  className,
}: {
  color?: string;
  name?: string;
  className?: string;
}) {
  if (!color || !name) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <PresetDot color={color} className="size-2" />
      <span className="max-w-[18ch] min-w-0 truncate">{name}</span>
    </span>
  );
}
