// Pill chips used by the torrent preset filter and the phone-size settings sections.

import { Plus, Tag } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** Single choice; tapping the chosen chip again keeps it. */
export function ChipStrip({
  value,
  onValueChange,
  className,
  ...props
}: {
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
  "aria-label": string;
  children: React.ReactNode;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="lg"
      value={value}
      onValueChange={(v) => v && onValueChange(v)}
      className={cn(
        "no-scrollbar -mx-4 w-auto overflow-x-auto rounded-none px-4 py-1 md:-mx-6 md:flex-wrap md:px-6 lg:mx-0 lg:px-0",
        className,
      )}
      {...props}
    />
  );
}

/** Marks a preset, in its colour. */
export function PresetIcon({ color }: { color: string }) {
  return (
    <Tag
      aria-hidden="true"
      className="size-3.5 shrink-0 fill-current [&>circle]:stroke-background"
      style={{ color }}
    />
  );
}

export function PresetChip({
  value,
  active,
  color,
  label,
  icon,
  count,
}: {
  value: string;
  active: boolean;
  color?: string;
  label: string;
  icon?: React.ReactNode;
  count?: number;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    // Not scrollIntoView: that can move the page as well as the strip.
    const chip = ref.current;
    const strip = chip?.parentElement;
    if (!active || !chip || !strip) return;
    strip.scrollTo({
      left:
        chip.offsetLeft -
        strip.offsetLeft -
        (strip.clientWidth - chip.offsetWidth) / 2,
    });
  }, [active]);

  return (
    <ToggleGroupItem ref={ref} value={value}>
      {icon ?? (color && <PresetIcon color={color} />)}
      <span className="max-w-[20ch] truncate">{label}</span>
      {count != null && <span className="opacity-70">{count}</span>}
    </ToggleGroupItem>
  );
}

export function NewChip({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      className="px-4 max-md:h-9 max-md:px-3.5"
    >
      <Plus />
      New preset
    </Button>
  );
}
