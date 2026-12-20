import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Files,
  Search,
} from "lucide-react";
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { z } from "zod";

import { NextAnnounce, nextAnnounceMs } from "@/components/next-announce";
import { PresetChipStrip } from "@/components/preset-chip-strip";
import { PresetPill } from "@/components/preset-pill";
import { RatioBadge } from "@/components/ratio-badge";
import { SlotsGauge } from "@/components/slots-gauge";
import { SpeedChart } from "@/components/speed-chart";
import {
  TorrentActions,
  TorrentActionsKebab,
  TorrentRowContextMenu,
  useTorrentDialog,
} from "@/components/torrent-actions";
import { TorrentDetailSheet } from "@/components/torrent-detail-sheet";
import {
  describe,
  TorrentStatusBadge,
  TorrentStatusIcon,
} from "@/components/torrent-status-badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMediaQuery } from "@/hooks/use-media-query";
import { downloadProgress, fmtBytes, fmtSpeed } from "@/lib/format";
import { usePresetSelection } from "@/lib/preset-context";
import {
  presetsQuery,
  usePresets,
  useStats,
  useSystemUsage,
  useTorrents,
} from "@/lib/queries";
import { speedPoints } from "@/lib/speed-history";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

const searchSchema = z.object({
  selected: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authed/")({
  validateSearch: searchSchema,
  // Chips wrap above the cards; waiting for them keeps the page from jumping on load.
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(presetsQuery).catch(() => {}),
  component: TorrentsPage,
});

type SortKey =
  | "name"
  | "state"
  | "size"
  | "ratio"
  | "upload_speed"
  | "download_speed"
  | "swarm"
  | "next";
type SortDir = "asc" | "desc";
type Sort = { key: SortKey; dir: SortDir; userSet: boolean };

const SORT_LABELS: Record<SortKey, string> = {
  state: "Status",
  name: "Name",
  size: "Size",
  ratio: "Ratio",
  upload_speed: "Upload",
  download_speed: "Download",
  swarm: "Seeders",
  next: "Next announce",
};

const ROW_STEP = 16;
/** Typical row heights; they hold the page length until the real rows arrive. */
const ROW_PX = { table: 59, list: 112 };

type Filter = "all" | "active" | "queued" | "stopped";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "queued", label: "Queued" },
  { value: "stopped", label: "Stopped" },
];

const isActive = (t: Torrent) =>
  t.state === "downloading" || t.state === "seeding";

function matchesFilter(t: Torrent, filter: Filter): boolean {
  if (filter === "all") return true;
  return filter === "active" ? isActive(t) : t.state === filter;
}

const STATE_RANK: Record<Torrent["state"], number> = {
  downloading: 0,
  seeding: 1,
  queued: 2,
  stopped: 3,
};

function compareBy(a: Torrent, b: Torrent, key: SortKey): number {
  switch (key) {
    case "name":
      return a.name.localeCompare(b.name);
    case "state":
      return STATE_RANK[a.state] - STATE_RANK[b.state];
    case "size":
      return (a.size ?? 0) - (b.size ?? 0);
    case "ratio": {
      const ra = (a.uploaded ?? 0) / Math.max(1, a.size ?? 1);
      const rb = (b.uploaded ?? 0) / Math.max(1, b.size ?? 1);
      return ra - rb;
    }
    case "upload_speed":
      return (a.upload_speed ?? 0) - (b.upload_speed ?? 0);
    case "download_speed":
      return (a.download_speed ?? 0) - (b.download_speed ?? 0);
    case "swarm":
      return (a.seeders ?? 0) - (b.seeders ?? 0);
    case "next":
      return nextAnnounceMs(a) - nextAnnounceMs(b);
  }
}

function sortTorrents(rows: Torrent[], key: SortKey, dir: SortDir): Torrent[] {
  const sign = dir === "asc" ? 1 : -1;
  const out = [...rows];
  out.sort((a, b) => {
    const primary = sign * compareBy(a, b, key);
    if (primary !== 0) return primary;
    return a.queue_position - b.queue_position;
  });
  return out;
}

function TorrentsPage() {
  const navigate = useNavigate();
  const { selected } = Route.useSearch();
  const { activeId } = usePresetSelection();
  const { data: presets } = usePresets();
  // Pull a wide page so list-level sort works across all rows in the active scope.
  const { data: page, isLoading } = useTorrents({
    presetId: activeId,
    offset: 0,
    limit: 200,
  });
  const data = page?.items;

  const presetById = useMemo(
    () => new Map((presets ?? []).map((p) => [p.id, p])),
    [presets],
  );
  const totals = useMemo(() => {
    const t: Record<string, number> = { all: 0 };
    for (const p of presets ?? []) {
      const n = p.rollup?.torrent_count ?? 0;
      t[p.id] = n;
      t.all += n;
    }
    return t;
  }, [presets]);

  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>({
    key: "state",
    dir: "asc",
    userSet: false,
  });
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (data ?? []).filter(
      (t) =>
        matchesFilter(t, filter) && (!q || t.name.toLowerCase().includes(q)),
    );
    return sortTorrents(rows, sort.key, sort.dir);
  }, [data, filter, query, sort]);
  const deferred = useDeferredValue(matching);
  // Never a stale "no torrents" while the first rows are ready.
  const torrents = deferred.length ? deferred : matching;
  // Paint the first screenful, then build the rest in steps without blocking taps or animations.
  const [built, setBuilt] = useState(ROW_STEP);
  useEffect(() => {
    if (built < torrents.length)
      startTransition(() => setBuilt(built + ROW_STEP));
  }, [built, torrents.length]);
  const shown = torrents.slice(0, built);
  const missing = torrents.length - shown.length;
  const onSort = (key: SortKey) => {
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "asc" ? "desc" : "asc", userSet: true }
        : { key, dir: "asc", userSet: true },
    );
  };

  // One layout at a time: building both doubles the work of opening this page.
  const wide = useMediaQuery("(min-width: 48rem)");
  const open = useCallback(
    (infoHash: string | undefined | null) => {
      if (!infoHash) return;
      // The sheet opens over the list, so the list must not scroll.
      navigate({
        to: "/",
        search: { selected: infoHash },
        resetScroll: false,
      });
    },
    [navigate],
  );
  const close = () =>
    navigate({ to: "/", search: {}, replace: true, resetScroll: false });

  return (
    <>
      {/* The highlighted nav item already names the page on screen. */}
      <h1 className="sr-only">Torrents</h1>
      <PresetChipStrip
        totals={totals}
        onCreate={() =>
          navigate({ to: "/config", search: { new: "1" } as never })
        }
      />

      <div className="mt-2 grid grid-cols-2 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,1.15fr)]">
        <SpeedCards presetId={activeId} />
        <SlotsCard presetId={activeId} torrents={data ?? []} />
        <HostCard />

        <Card bleed className="col-span-full gap-0 py-0">
          <div className="flex flex-col gap-2 px-4 pt-1 pb-3 md:flex-row md:items-center md:py-3">
            <ToggleGroup
              type="single"
              spacing={1}
              value={filter}
              onValueChange={(v) => v && setFilter(v as Filter)}
              aria-label="Filter by status"
              className="tab-slide relative bg-muted p-1 max-md:w-full"
            >
              {FILTERS.map((f) => (
                <ToggleGroupItem
                  key={f.value}
                  value={f.value}
                  className="max-md:flex-1 max-md:px-2"
                >
                  {f.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="flex items-center gap-2 md:ml-auto md:w-72">
              <InputGroup className="max-md:h-9">
                <InputGroupAddon>
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  placeholder="Search"
                  aria-label="Search torrents by name"
                />
              </InputGroup>
              <NativeSelect
                aria-label="Sort by"
                value={sort.key}
                onChange={(e) =>
                  setSort((s) => ({
                    key: e.target.value as SortKey,
                    dir: s.dir,
                    userSet: true,
                  }))
                }
                className="w-30 shrink-0 md:hidden [&>select]:h-9"
              >
                {Object.entries(SORT_LABELS).map(([key, label]) => (
                  <NativeSelectOption key={key} value={key}>
                    {label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button
                variant="secondary"
                size="icon-sm"
                className="md:hidden"
                aria-label={
                  sort.dir === "asc" ? "Sort descending" : "Sort ascending"
                }
                onClick={() => onSort(sort.key)}
              >
                {sort.dir === "asc" ? <ArrowUp /> : <ArrowDown />}
              </Button>
            </div>
          </div>

          {torrents.length === 0 ? (
            <Empty className="rounded-none border-t border-solid py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Files aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {isLoading
                    ? "Loading torrents…"
                    : data?.length
                      ? "No torrents match"
                      : "No torrents yet"}
                </EmptyTitle>
                {!isLoading && (
                  <EmptyDescription>
                    {data?.length
                      ? "Try another name or status."
                      : "Add a .torrent file to start announcing."}
                  </EmptyDescription>
                )}
              </EmptyHeader>
            </Empty>
          ) : wide ? (
            <div className="border-t">
              <Table className="table-fixed [&_td]:py-2 [&_th]:h-9">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <SortableHead sortKey="name" sort={sort} onSort={onSort} />
                    <SortableHead
                      sortKey="state"
                      sort={sort}
                      onSort={onSort}
                      className="w-38"
                    />
                    <SortableHead
                      sortKey="size"
                      sort={sort}
                      onSort={onSort}
                      className="hidden w-24 text-right lg:table-cell"
                    />
                    <SortableHead
                      sortKey="ratio"
                      sort={sort}
                      onSort={onSort}
                      className="w-20 text-right lg:w-24"
                    />
                    <SortableHead
                      sortKey="upload_speed"
                      sort={sort}
                      onSort={onSort}
                      className="w-26 text-right lg:w-28"
                    />
                    <SortableHead
                      sortKey="download_speed"
                      sort={sort}
                      onSort={onSort}
                      className="w-26 text-right lg:w-28"
                    />
                    <SortableHead
                      sortKey="swarm"
                      sort={sort}
                      onSort={onSort}
                      label="Seeds / peers"
                      className="hidden w-32 text-right lg:table-cell"
                    />
                    <SortableHead
                      sortKey="next"
                      sort={sort}
                      onSort={onSort}
                      className="hidden w-36 text-right xl:table-cell"
                    />
                    <TableHead className="w-16">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((t) => (
                    <TorrentRow
                      key={t.id}
                      t={t}
                      onOpen={open}
                      presetName={presetById.get(t.preset_id)?.name}
                      presetColor={presetById.get(t.preset_id)?.color}
                    />
                  ))}
                  {missing > 0 && (
                    <tr style={{ height: missing * ROW_PX.table }} />
                  )}
                </TableBody>
              </Table>
            </div>
          ) : (
            <ul className="divide-y border-t">
              {shown.map((t) => (
                <TorrentItem
                  key={t.id}
                  t={t}
                  onOpen={open}
                  presetName={presetById.get(t.preset_id)?.name}
                  presetColor={presetById.get(t.preset_id)?.color}
                />
              ))}
              {missing > 0 && (
                <li
                  aria-hidden="true"
                  style={{ height: missing * ROW_PX.list }}
                />
              )}
            </ul>
          )}
          {page && page.total > page.items.length && (
            <p className="border-t px-4 py-3 md:px-5 text-xs text-muted-foreground">
              Showing the first {page.items.length} of {page.total} torrents.
              Pick a preset to narrow the list.
            </p>
          )}
        </Card>
      </div>

      <TorrentDetailSheet infoHash={selected ?? null} onClose={close} />
    </>
  );
}

/* ───────────────────────── Summary cards ───────────────────────── */

/** Each speed is one surface: the reading on top, its history running out along the bottom. */
const SpeedCards = memo(function SpeedCards({
  presetId,
}: {
  presetId: string;
}) {
  const { data: stats, dataUpdatedAt } = useStats(presetId);
  return (["upload_speed", "download_speed"] as const).map((key) => {
    const up = key === "upload_speed";
    const Icon = up ? ArrowUp : ArrowDown;
    const label = up ? "Upload" : "Download";
    const points = speedPoints(presetId, up ? "upload" : "download");
    // Presets refresh less often than stats; the live reading closes the gap to now.
    if (stats && dataUpdatedAt > (points.at(-1)?.at ?? 0)) {
      points.push({ at: dataUpdatedAt, value: stats[key] });
    }
    const peak = Math.max(0, ...points.map((p) => p.value ?? 0));
    const [value, unit] = (stats ? fmtSpeed(stats[key]) : "—").split(" ");
    return (
      <section
        key={key}
        className={cn(
          "flex min-w-0 flex-col overflow-hidden rounded-3xl",
          up ? "bg-tile text-tile-foreground" : "bg-signal/16",
        )}
      >
        <header className="flex flex-wrap items-center justify-between gap-x-3 px-4 pt-3">
          <h2 className="flex items-center gap-1.5 text-sm font-medium">
            <Icon
              aria-hidden="true"
              strokeWidth={2.5}
              className={cn("size-4", !up && "text-signal")}
            />
            {label}
          </h2>
          <p
            className={cn(
              "text-xs tabular-nums",
              up ? "opacity-75" : "text-muted-foreground",
            )}
          >
            Peak {fmtSpeed(peak)}
          </p>
          <p className="mt-0.5 w-full text-3xl leading-none whitespace-nowrap tabular-nums">
            {value}
            {unit && <span className="ml-1 text-base opacity-70">{unit}</span>}
          </p>
        </header>
        <SpeedChart
          points={points}
          label={`${label} speed`}
          className={cn("flex-1", !up && "text-signal")}
        />
      </section>
    );
  });
});

function SlotsCard({
  presetId,
  torrents,
}: {
  presetId: string;
  torrents: Torrent[];
}) {
  const { data: stats } = useStats(presetId);
  const slots = stats?.max_active_torrents ?? 0;
  const active = stats?.active_torrents ?? 0;
  const waiting = stats?.waiting_torrents ?? 0;
  const downloading = torrents.filter((t) => t.state === "downloading").length;
  const seeding = Math.max(0, active - downloading);
  const rows = [
    { label: "Seeding", count: seeding, dot: "bg-success" },
    { label: "Downloading", count: downloading, dot: "bg-signal" },
    {
      label: "Queued",
      count: waiting,
      dot: "border-2 border-muted-foreground",
    },
    {
      label: "Stopped",
      count: (stats?.tracked_metainfo_torrents ?? 0) - active - waiting,
      dot: "bg-muted-foreground/50",
    },
  ];
  return (
    <Card className="col-span-2 flex-row items-center gap-4 px-4 py-3 md:col-span-1">
      <SlotsGauge
        seeding={seeding}
        downloading={downloading}
        slots={slots}
        className="w-28 shrink-0 2xl:w-36"
      />
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">Active slots</h2>
        <dl className="mt-1 text-xs leading-5">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center gap-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", r.dot)}
                />
                {r.label}
              </dt>
              <span
                aria-hidden="true"
                className="min-w-2 flex-1 border-t border-dashed border-input"
              />
              <dd className="text-sm leading-5 font-semibold">{r.count}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

const HostCard = memo(function HostCard() {
  const { data } = useSystemUsage();
  const usage = (u?: { used: number; total: number } | null) => {
    if (!u?.total) return { value: null, detail: "Unavailable" };
    const [used, unit] = fmtBytes(u.used).split(" ");
    const total = fmtBytes(u.total);
    // Name a shared unit once, so the line fits a phone column.
    return {
      value: u.used / u.total,
      detail: `${used}${total.endsWith(` ${unit}`) ? "" : ` ${unit}`} / ${total}`,
    };
  };
  const cores = data ? Number(data.cpu.cores.toFixed(2)) : 0;
  const rows = data
    ? [
        {
          label: "CPU",
          value: data.cpu.percent / 100,
          detail: `${cores} ${cores === 1 ? "core" : "cores"}`,
        },
        { label: "Memory", ...usage(data.memory) },
        { label: "Disk", ...usage(data.disk) },
      ]
    : ["CPU", "Memory", "Disk"].map((label) => ({
        label,
        value: null,
        detail: "",
      }));
  const limited = data?.cpu.limited || data?.memory.limited;
  return (
    <Card className="col-span-2 justify-between gap-2 px-4 py-3 md:col-span-1">
      <h2 className="font-medium">{limited ? "Container" : "Host"}</h2>
      <div className="grid flex-1 grid-cols-[1fr_1.25fr_1.2fr] content-between gap-x-3 gap-y-2 md:grid-cols-1">
        {rows.map((r) => (
          <div
            key={r.label}
            className="grid grid-cols-[1fr_auto] content-start items-center gap-x-1 gap-y-1.5 md:gap-x-2 md:grid-cols-[3.5rem_2.5rem_minmax(2rem,1fr)_6.75rem]"
          >
            <p className="text-xs text-muted-foreground">{r.label}</p>
            <p className="leading-none font-semibold tabular-nums">
              {r.value === null ? "—" : `${Math.round(r.value * 100)}%`}
            </p>
            <Progress
              className="h-2 max-md:col-span-2"
              value={(r.value ?? 0) * 100}
              indicatorClassName={
                (r.value ?? 0) > 0.9 ? "bg-destructive" : "bg-foreground"
              }
              aria-label={`${r.label} in use`}
              aria-valuetext={r.detail}
            />
            <p className="text-xs whitespace-nowrap text-muted-foreground tabular-nums max-md:col-span-2 md:text-right">
              {r.detail}
            </p>
          </div>
        ))}
      </div>
    </Card>
  );
});

/* ───────────────────────── Torrent list ───────────────────────── */

function SortableHead({
  sortKey,
  sort,
  onSort,
  label = SORT_LABELS[sortKey],
  className,
}: {
  sortKey: SortKey;
  sort: Sort;
  onSort: (k: SortKey) => void;
  label?: string;
  className?: string;
}) {
  const sorted = sort.key === sortKey && sort.userSet;
  const Arrow = sort.dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <TableHead
      className={className}
      aria-sort={
        sorted ? (sort.dir === "asc" ? "ascending" : "descending") : undefined
      }
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground",
          sorted && "text-foreground",
        )}
      >
        {label}
        {sorted && <Arrow className="size-3.5" aria-hidden="true" />}
      </button>
    </TableHead>
  );
}

interface TorrentProps {
  t: Torrent;
  onOpen: (h: string | null | undefined) => void;
  // Not the preset itself: its totals change on every poll and would redraw each row.
  presetName?: string;
  presetColor?: string;
}

function DownloadBar({ t, className }: { t: Torrent; className?: string }) {
  const progress = downloadProgress(t);
  if (progress === null) return null;
  const percent = `${Math.floor(progress * 100)}%`;
  return (
    <span className={cn("flex items-center gap-2 text-xs", className)}>
      <Progress
        className="h-2"
        value={progress * 100}
        indicatorClassName="bg-signal"
        aria-label="Downloaded"
        aria-valuetext={percent}
      />
      <span className="text-muted-foreground tabular-nums">{percent}</span>
    </span>
  );
}

const quiet = (bps?: number | null) => (bps ? "" : "text-muted-foreground");

const TorrentRow = memo(function TorrentRow({
  t,
  onOpen,
  presetName,
  presetColor,
}: TorrentProps) {
  const { setDialog, dialog } = useTorrentDialog(t);

  return (
    <>
      <TorrentRowContextMenu t={t} onDialog={setDialog}>
        <TableRow
          className="cursor-pointer"
          onClick={() => onOpen(t.info_hash)}
        >
          <TableCell>
            <div className="flex min-w-0 items-center gap-3">
              <TorrentStatusIcon t={t} />
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  title={t.name}
                  className="block max-w-full truncate rounded-sm text-left font-semibold"
                >
                  {t.name}
                </button>
                <div className="mt-0.5 flex items-center gap-3">
                  {presetName && presetColor && (
                    <PresetPill color={presetColor} name={presetName} />
                  )}
                  <DownloadBar t={t} className="w-32" />
                </div>
              </div>
            </div>
          </TableCell>
          <TableCell>
            <TorrentStatusBadge t={t} />
          </TableCell>
          <TableCell className="hidden text-right tabular-nums lg:table-cell">
            {fmtBytes(t.size)}
          </TableCell>
          <TableCell className="text-right font-medium tabular-nums">
            <RatioBadge t={t} />
          </TableCell>
          <TableCell
            className={cn("text-right tabular-nums", quiet(t.upload_speed))}
          >
            {fmtSpeed(t.upload_speed)}
          </TableCell>
          <TableCell
            className={cn("text-right tabular-nums", quiet(t.download_speed))}
          >
            {fmtSpeed(t.download_speed)}
          </TableCell>
          <TableCell className="hidden text-right tabular-nums lg:table-cell">
            {t.seeders ?? "—"} / {t.leechers ?? "—"}
          </TableCell>
          <TableCell className="hidden text-right tabular-nums xl:table-cell">
            <NextAnnounce t={t} bar />
          </TableCell>
          <TableCell
            className="text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <TorrentActionsKebab t={t} onDialog={setDialog} />
          </TableCell>
        </TableRow>
      </TorrentRowContextMenu>
      {dialog}
    </>
  );
});

const TorrentItem = memo(function TorrentItem({
  t,
  onOpen,
  presetName,
  presetColor,
}: TorrentProps) {
  return (
    <li className="relative flex items-start gap-3 px-4 py-3 [contain-intrinsic-size:auto_112px] [content-visibility:auto] active:bg-muted/60">
      <TorrentStatusIcon t={t} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          {/* The overlay makes the whole row tappable without nesting the menu in a button. */}
          <button
            type="button"
            onClick={() => onOpen(t.info_hash)}
            className="min-w-0 flex-1 truncate text-left text-base font-semibold outline-none after:absolute after:inset-0 after:-outline-offset-2 after:outline-ring focus-visible:after:outline-2"
          >
            {t.name}
          </button>
          <div className="relative z-10 -my-1.5 -mr-2">
            <TorrentActions t={t} />
          </div>
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-x-3 text-xs text-muted-foreground tabular-nums">
          <span className="shrink-0">{describe(t).label}</span>
          <span className="shrink-0">{fmtBytes(t.size)}</span>
          {presetName && presetColor && (
            <PresetPill
              color={presetColor}
              name={presetName}
              className="min-w-0"
            />
          )}
          <NextAnnounce
            t={t}
            className="ml-auto shrink-0 text-sm text-foreground"
          />
        </div>
        <DownloadBar t={t} className="mt-1.5" />
        <dl className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
          <ItemStat label="Ratio">
            <RatioBadge t={t} />
          </ItemStat>
          {!!t.upload_speed && (
            <ItemStat
              label={
                <ArrowUp aria-label="Upload" className="size-4 text-success" />
              }
            >
              {fmtSpeed(t.upload_speed)}
            </ItemStat>
          )}
          {!!t.download_speed && (
            <ItemStat
              label={
                <ArrowDown
                  aria-label="Download"
                  className="size-4 text-signal"
                />
              }
            >
              {fmtSpeed(t.download_speed)}
            </ItemStat>
          )}
        </dl>
      </div>
    </li>
  );
});

function ItemStat({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
