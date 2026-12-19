import { useId } from "react";
import { Area, AreaChart, XAxis, YAxis } from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { fmtSpeed } from "@/lib/format";
import type { SpeedPoint } from "@/lib/speed-history";
import { cn } from "@/lib/utils";

const fmtTime = (at: number, seconds = false) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
  });

/** One speed over time, drawn in the current text colour. `points` are oldest first. */
export function SpeedChart({
  points,
  label,
  className,
}: {
  points: SpeedPoint[];
  label: string;
  className?: string;
}) {
  const hatchId = useId();
  if (points.length < 2) {
    // Same boxes as the chart, so nothing moves when it arrives.
    return (
      <div className={cn("flex flex-col text-xs", className)}>
        <div className="grid shrink-0 grow basis-12 place-items-center">
          Collecting samples…
        </div>
        <div aria-hidden="true" className="py-1">
          &nbsp;
        </div>
      </div>
    );
  }

  const start = points[0].at;
  const now = points[points.length - 1];
  const peak = Math.max(...points.map((p) => p.value ?? 0));
  const config = { value: { label } } satisfies ChartConfig;

  return (
    <div className={cn("flex flex-col", className)}>
      <div className="relative shrink-0 grow basis-12">
        <ChartContainer
          config={config}
          role="img"
          aria-label={`${label} from ${fmtTime(start)} to now. Now ${fmtSpeed(now.value)}, peak ${fmtSpeed(peak)}.`}
          className="absolute inset-0 aspect-auto"
        >
          <AreaChart
            data={points}
            margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
          >
            <defs>
              <pattern
                id={hatchId}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-45)"
              >
                <rect width="6" height="6" fill="currentColor" opacity="0.06" />
                <path d="M0 0V6" stroke="currentColor" opacity="0.7" />
              </pattern>
            </defs>
            <XAxis
              hide
              dataKey="at"
              type="number"
              domain={["dataMin", "dataMax"]}
            />
            <YAxis hide domain={[0, Math.max(peak, 1)]} />
            <ChartTooltip
              isAnimationActive={false}
              cursor={{ stroke: "currentColor", strokeDasharray: "4 4" }}
              content={
                <ChartTooltipContent
                  hideLabel
                  formatter={(value, _name, item) => (
                    <span className="whitespace-nowrap">
                      {fmtSpeed(Number(value))}
                      <span className="ml-2 opacity-60">
                        {fmtTime(item.payload.at, true)}
                      </span>
                    </span>
                  )}
                />
              }
            />
            <Area
              dataKey="value"
              type="monotone"
              stroke="currentColor"
              strokeWidth={2}
              fill={`url(#${hatchId})`}
              fillOpacity={1}
              isAnimationActive={false}
              activeDot={{
                r: 5,
                fill: "#fff",
                stroke: "currentColor",
                strokeWidth: 2.5,
              }}
            />
          </AreaChart>
        </ChartContainer>
      </div>
      <div
        aria-hidden="true"
        className="flex justify-between px-4 py-1 text-xs font-semibold"
      >
        <span>{fmtTime(start)}</span>
        <span>Now</span>
      </div>
    </div>
  );
}
