import { memo } from "react";
import { Pie, PieChart } from "recharts";

import { ChartContainer } from "@/components/ui/chart";
import { cn } from "@/lib/utils";

const MAX_SEGMENTS = 24;

/** One segment per slot (grouped above 24): seeding, then downloading, then free slots. */
export const SlotsGauge = memo(function SlotsGauge({
  seeding,
  downloading,
  slots,
  className,
}: {
  seeding: number;
  downloading: number;
  slots: number;
  className?: string;
}) {
  const active = seeding + downloading;
  const count = Math.min(Math.max(slots, 1), MAX_SEGMENTS);
  const share = (n: number) => Math.ceil((n / Math.max(slots, 1)) * count);
  const segments = Array.from({ length: count }, (_, i) => ({
    size: 1,
    fill:
      i < share(seeding)
        ? "var(--success)"
        : i < share(active)
          ? "var(--signal)"
          : "color-mix(in oklch, var(--foreground) 13%, transparent)",
  }));

  return (
    <div
      role="img"
      aria-label={`${active} of ${slots} slots in use`}
      className={cn("relative aspect-[2/1.2]", className)}
    >
      <ChartContainer config={{}} className="absolute inset-0 aspect-auto">
        <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
          <Pie
            data={segments}
            dataKey="size"
            cx="50%"
            cy="83%"
            startAngle={192}
            endAngle={-12}
            innerRadius="104%"
            outerRadius="164%"
            paddingAngle={count > 1 ? 2.5 : 0}
            cornerRadius={5}
            stroke="none"
            isAnimationActive={false}
          />
        </PieChart>
      </ChartContainer>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="text-2xl leading-none">{active}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          of {slots} {slots === 1 ? "slot" : "slots"}
        </p>
      </div>
    </div>
  );
});
