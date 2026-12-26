import { PresetIcon } from "@/components/preset-chip";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Inline preset name with its icon. Empty until the preset is known. */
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
    <Badge
      variant="ghost"
      className={cn("shrink gap-1 text-muted-foreground", className)}
    >
      <PresetIcon color={color} />
      <span className="max-w-[18ch] min-w-0 truncate">{name}</span>
    </Badge>
  );
}
