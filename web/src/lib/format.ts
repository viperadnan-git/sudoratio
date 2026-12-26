// Number / size / time formatting helpers used across the dashboard.

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

function fmtUnits(n: number, base: number): string {
  let v = n;
  let i = 0;
  while (v >= base && i < SIZE_UNITS.length - 1) {
    v /= base;
    i++;
  }
  const digits = i === 0 || v >= 100 ? 0 : 2;
  return `${Number(v.toFixed(digits))} ${SIZE_UNITS[i]}`;
}

/**
 * Sizes step by 1024, like torrent clients.
 * `of` adds a total and puts both in its unit: 0.9 / 64 GB.
 */
export function fmtBytes(
  bytes?: number | null,
  { of }: { of?: number } = {},
): string {
  if (of === undefined) return fmtUnits(bytes ?? 0, 1024);
  const unit = fmtUnits(of, 1024).split(" ")[1];
  const size = 1024 ** SIZE_UNITS.indexOf(unit);
  const fmt = (n: number) =>
    Number((n / size).toFixed(n / size >= 100 ? 0 : 1));
  return `${fmt(bytes ?? 0)} / ${fmt(of)} ${unit}`;
}

/** Speeds step by 1000, like the KB/s limits in a preset. */
export const fmtSpeed = (bps?: number | null) =>
  `${fmtUnits(bps ?? 0, 1000)}/s`;

const compact = new Intl.NumberFormat("en", { notation: "compact" });

/** Swarm counts: exact below 10,000, then 12K, 1.2M. */
export function fmtCount(n?: number | null): string {
  if (n == null) return "—";
  return n < 10_000 ? String(n) : compact.format(n);
}

const TIME_UNITS = [
  ["y", 31_536_000],
  ["d", 86_400],
  ["h", 3_600],
  ["m", 60],
  ["s", 1],
] as const;

/**
 * The two largest units, without zeros: 45s, 2m3s, 30m, 1h5m, 3d4h, 2y40d.
 * `rounded` gives one unit, for waits that are only a guess: 45s, 90m, 9h, 6d, 3y.
 */
export function fmtDuration(seconds: number, { rounded = false } = {}): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (rounded) {
    const [unit, size] =
      TIME_UNITS.find(([, size]) => seconds >= 2 * size) ?? TIME_UNITS[4];
    return `${Math.round(seconds / size)}${unit}`;
  }
  const s = Math.ceil(seconds);
  const i = TIME_UNITS.findIndex(([, size]) => s >= size);
  if (i < 0) return "0s";
  const [unit, size] = TIME_UNITS[i];
  const next = TIME_UNITS[i + 1];
  const rest = next ? Math.floor((s % size) / next[1]) : 0;
  return `${Math.floor(s / size)}${unit}${rest ? `${rest}${next[0]}` : ""}`;
}

export function fmtRelativeTime(unixMs?: number | null): string {
  if (!unixMs) return "never";
  const diff = Date.now() - unixMs;
  return diff < 0 ? "in the future" : `${fmtDuration(diff / 1000)} ago`;
}

export function fmtRatio(
  uploaded?: number | null,
  size?: number | null,
): string {
  const u = uploaded ?? 0;
  const s = size ?? 0;
  if (s === 0) return "–";
  const ratio = u / s;
  if (ratio >= 10_000) return compact.format(ratio);
  return ratio.toFixed(ratio >= 100 ? 0 : 2);
}

/** Share downloaded, 0–1. Null unless the torrent is downloading. */
export function downloadProgress(t: {
  state: string;
  size?: number | null;
  left?: number | null;
}): number | null {
  if (t.state !== "downloading" || !t.size) return null;
  return Math.max(0, Math.min(1, 1 - (t.left ?? t.size) / t.size));
}

/** Rounded down, so 100% means done. */
export const fmtPercent = (share: number) => `${Math.floor(share * 100)}%`;

export const isActive = (t: { state: string }) =>
  t.state === "downloading" || t.state === "seeding";
