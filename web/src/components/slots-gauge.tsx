import { memo } from "react";

import { fmtCount } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX_SEGMENTS = 24;

/* The arc, in viewBox units and degrees clockwise from the left. */
const CENTER = { x: 100, y: 100 };
const INNER = 64.5;
const OUTER = 96.5;
const START = -12;
const SWEEP = 204;
const GAP = 2.5;
/** Outlines each segment in its own colour, which rounds its corners. */
const ROUNDING = 4;

function segmentPath(i: number, count: number): string {
  const size = (SWEEP - GAP * (count - 1)) / count;
  const from = START + i * (size + GAP);
  const point = (radius: number, end: boolean) => {
    const inset = ROUNDING / 2 / radius;
    const angle =
      ((end ? from + size : from) * Math.PI) / 180 + (end ? -inset : inset);
    const x = CENTER.x - radius * Math.cos(angle);
    const y = CENTER.y - radius * Math.sin(angle);
    return `${x.toFixed(2)} ${y.toFixed(2)}`;
  };
  const large = size > 180 ? 1 : 0;
  return `M${point(OUTER, false)}A${OUTER} ${OUTER} 0 ${large} 1 ${point(OUTER, true)}L${point(INNER, true)}A${INNER} ${INNER} 0 ${large} 0 ${point(INNER, false)}Z`;
}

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
  const most = Math.max(active, slots);
  const count = Math.min(Math.max(slots, 1), MAX_SEGMENTS);
  const share = (n: number) => Math.ceil((n / Math.max(slots, 1)) * count);
  const tone = (i: number) =>
    i < share(seeding)
      ? "text-success"
      : i < share(active)
        ? "text-signal"
        : "opacity-13";

  const segments = Array.from({ length: count }, (_, i) => ({
    d: segmentPath(i, count),
    className: tone(i),
  }));

  return (
    <div
      role="img"
      aria-label={`${active} of ${slots} slots in use`}
      className={cn("relative aspect-[2/1.2]", className)}
    >
      <svg
        viewBox="0 0 200 120"
        aria-hidden="true"
        className="absolute inset-0 size-full"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={ROUNDING}
        strokeLinejoin="round"
      >
        {segments.map((s) => (
          <path key={s.d} {...s} />
        ))}
      </svg>
      {/* On the arc's baseline. It shrinks from three digits and stacks from four, to stay clear of the arc. */}
      <p
        className={cn(
          "absolute inset-x-0 text-center leading-none whitespace-nowrap tabular-nums",
          most > 99 ? "text-base leading-none" : "text-2xl leading-none",
          most > 999 ? "bottom-0" : "bottom-[12%]",
        )}
      >
        {fmtCount(active)}
        <span
          className={cn(
            "text-xs leading-none text-muted-foreground",
            most > 999 ? "block" : "ml-0.5",
          )}
        >
          / {fmtCount(slots)}
        </span>
      </p>
    </div>
  );
});
