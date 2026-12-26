import {
  createFileRoute,
  Link,
  redirect,
  useNavigate,
} from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Download,
  Files,
  Search,
  TriangleAlert,
  Upload,
  Users,
} from "lucide-react";
import {
  memo,
  type ReactNode,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { z } from "zod";

import { DownloadProgress } from "@/components/download-progress";
import { Highlight } from "@/components/highlight";
import { NextAnnounce } from "@/components/next-announce";
import { PresetChipStrip } from "@/components/preset-chip-strip";
import { PresetPill } from "@/components/preset-pill";
import { RatioBadge } from "@/components/ratio-badge";
import { SlotsGauge } from "@/components/slots-gauge";
import {
  TorrentActions,
  TorrentActionsKebab,
  TorrentRowContextMenu,
  useTorrentDialog,
} from "@/components/torrent-actions";
import { TorrentBulkBar } from "@/components/torrent-bulk-bar";
import { TorrentDetailSheet } from "@/components/torrent-detail-sheet";
import {
  describe,
  TONE,
  TorrentStatusBadge,
  TorrentStatusIcon,
} from "@/components/torrent-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Kbd } from "@/components/ui/kbd";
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
import { useActivePreset } from "@/hooks/use-active-preset";
import { useLongPress } from "@/hooks/use-long-press";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useTitle } from "@/hooks/use-title";
import {
  downloadProgress,
  fmtBytes,
  fmtCount,
  fmtDuration,
  fmtPercent,
  fmtRatio,
  fmtSpeed,
  isActive,
} from "@/lib/format";
import { lastPreset, rememberPreset } from "@/lib/last-preset";
import {
  presetsQuery,
  type TorrentSort,
  type TorrentsQuery,
  usePresets,
  useStats,
  useSystemUsage,
  useTorrents,
} from "@/lib/queries";
import { onShortcut, SHORTCUTS } from "@/lib/shortcut";
import type { Estimate, SeedingStatus, Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

type Sort = { key: TorrentSort; desc: boolean; userSet: boolean };

const SORT_LABELS: Record<TorrentSort, string> = {
  state: "Status",
  name: "Name",
  size: "Size",
  ratio: "Ratio",
  upload_speed: "Upload",
  download_speed: "Download",
  seeders: "Seeders",
  next_announce: "Next announce",
};

const searchSchema = z.object({
  /** Without one, the last preset shown opens. */
  preset: z.string().optional().catch(undefined),
  // The router reads a hand-typed `?query=24` as a number.
  query: z
    .union([z.string(), z.number().transform(String)])
    .optional()
    .catch(undefined),
  selected: z.string().optional().catch(undefined),
  status: z
    .enum(["active", "queued", "stopped", "attention"])
    .optional()
    .catch(undefined),
  sort: z
    .enum(Object.keys(SORT_LABELS) as [TorrentSort, ...TorrentSort[]])
    .optional()
    .catch(undefined),
  desc: z.literal(true).optional().catch(undefined),
});

export const Route = createFileRoute("/_authed/")({
  validateSearch: searchSchema,
  beforeLoad: ({ search, preload }) => {
    if (!search.preset) {
      const preset = lastPreset();
      if (preset) throw redirect({ to: "/", search: { ...search, preset } });
    } else if (!preload) rememberPreset(search.preset);
  },
  // Chips wrap above the cards; waiting for them keeps the page from jumping on load.
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(presetsQuery).catch(() => {}),
  component: TorrentsPage,
});

const PAGE_SIZE = 100;
const NO_TORRENTS: Torrent[] = [];
const ROW_STEP = 16;
/** Typical row heights; they hold the page length until the real rows arrive. */
const ROW_PX = { table: 59, tablet: 71, phone: 95 };

type Filter = TorrentsQuery["status"];

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "queued", label: "Queued" },
  { value: "stopped", label: "Stopped" },
];

function TorrentsPage() {
  useTitle("Torrents");
  const navigate = useNavigate({ from: "/" });
  const {
    preset,
    selected,
    status,
    sort: sortKey,
    desc,
    query = "",
  } = Route.useSearch();
  const activeId = useActivePreset();
  const { data: presets } = usePresets();
  const { data: stats } = useStats(activeId);
  // A deleted preset leaves the URL and the memory.
  const gone = !!preset && !!presets && !activeId;
  useEffect(() => {
    if (!gone) return;
    rememberPreset(undefined);
    navigate({
      search: (s) => ({ ...s, preset: undefined }),
      replace: true,
      resetScroll: false,
    });
  }, [gone, navigate]);
  const filter: Filter = status ?? "all";
  const sort: Sort = {
    key: sortKey ?? "state",
    desc: !!desc,
    userSet: !!sortKey,
  };
  const setView = (view: Partial<z.infer<typeof searchSchema>>) =>
    navigate({
      search: (s) => ({ ...s, ...view }),
      replace: true,
      resetScroll: false,
    });
  const [search, setSearch] = useState(query);
  // Redrawing every row must not hold up typing.
  const highlight = useDeferredValue(search);
  const searchInput = useRef<HTMLInputElement>(null);
  // The URL follows once typing pauses: Safari throws after too many history updates.
  const written = useRef(query);
  useEffect(() => {
    if (search === written.current) return;
    const timer = setTimeout(() => {
      written.current = search;
      navigate({
        search: (s) => ({ ...s, query: search || undefined }),
        replace: true,
        resetScroll: false,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [search, navigate]);
  // Any other change to the URL, such as Back, replaces the text.
  useEffect(() => {
    if (query === written.current) return;
    written.current = query;
    setSearch(query);
  }, [query]);
  useEffect(
    () =>
      onShortcut("search", () => {
        searchInput.current?.focus();
        searchInput.current?.select();
      }),
    [],
  );
  const [limit, setLimit] = useState(PAGE_SIZE);
  const {
    data: page,
    errorUpdatedAt,
    isPlaceholderData,
  } = useTorrents({
    presetId: activeId,
    status: filter,
    search,
    sort: sort.key,
    desc: sort.desc,
    limit,
  });
  const items = page?.items ?? NO_TORRENTS;
  const narrowed = filter !== "all" || search.trim() !== "";
  // Kept while selected, so the list never shows a filter that isn't there.
  const attention = stats?.attention_torrents ?? 0;
  const showAttention = attention > 0 || filter === "attention";

  const presetById = useMemo(
    () => new Map((presets ?? []).map((p) => [p.id, p])),
    [presets],
  );
  const deferred = useDeferredValue(items);
  // Never a stale "no torrents" while the first rows are ready.
  const torrents = deferred.length ? deferred : items;
  // Paint the first screenful, then build the rest in steps without blocking taps or animations.
  const [built, setBuilt] = useState(ROW_STEP);
  useEffect(() => {
    if (built < torrents.length)
      startTransition(() => setBuilt(built + ROW_STEP));
  }, [built, torrents.length]);
  const shown = torrents.slice(0, built);
  const missing = torrents.length - shown.length;
  const onSort = (key: TorrentSort) => {
    setView({ sort: key, desc: (sort.key === key && !sort.desc) || undefined });
  };

  // One layout at a time: building both doubles the work of opening this page.
  const wide = useMediaQuery("(min-width: 80rem)");
  const tablet = useMediaQuery("(min-width: 48rem)");
  const ListItem = tablet ? TabletItem : PhoneItem;
  const open = useCallback(
    (infoHash: string) => {
      // The sheet opens over the list, so the list must not scroll.
      navigate({
        search: (s) => ({ ...s, selected: infoHash }),
        resetScroll: false,
      });
    },
    [navigate],
  );

  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  // "Select all" first has to load the rest of the view.
  const [selectingAll, setSelectingAll] = useState(false);
  const clearSelection = useCallback(() => {
    setSelection(new Set());
    setSelectingAll(false);
  }, []);
  // Another view starts over, so no action reaches a torrent picked in the last one.
  const view = JSON.stringify([activeId, filter, search.trim()]);
  const [selectedIn, setSelectedIn] = useState(view);
  if (selectedIn !== view) {
    setSelectedIn(view);
    setLimit(PAGE_SIZE);
    clearSelection();
  }
  if (selectingAll && page && !isPlaceholderData) {
    setSelectingAll(false);
    setSelection(new Set(items.map((t) => t.id)));
  }
  const chosen = items.filter((t) => selection.has(t.id));
  // One that left the list is dropped, so it cannot come back selected unnoticed.
  if (chosen.length < selection.size)
    setSelection(new Set(chosen.map((t) => t.id)));
  const selecting = chosen.length > 0;
  const selectAll = () => {
    setLimit((l) => Math.max(l, page?.total ?? 0));
    setSelectingAll(true);
  };

  // Read by `toggle` without changing it on every poll, which would redraw each row.
  const order = useRef<string[]>([]);
  useEffect(() => {
    order.current = torrents.map((t) => t.id);
  }, [torrents]);
  const anchor = useRef("");
  const toggle = useCallback((id: string, range = false) => {
    const from = order.current.indexOf(anchor.current);
    const to = order.current.indexOf(id);
    anchor.current = id;
    setSelection((s) => {
      const next = new Set(s);
      if (range && s.size && from >= 0) {
        const [a, b] = from < to ? [from, to] : [to, from];
        for (const i of order.current.slice(a, b + 1)) next.add(i);
      } else if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const rowProps = (t: Torrent) => ({
    t,
    search: highlight,
    onOpen: selecting ? toggle : open,
    onSelect: toggle,
    selected: selecting ? selection.has(t.id) : undefined,
    presetName: presetById.get(t.preset_id)?.name,
    presetColor: presetById.get(t.preset_id)?.color,
  });
  const close = () => setView({ selected: undefined });

  return (
    <>
      {/* The highlighted nav item already names the page on screen. */}
      <h1 className="sr-only">Torrents</h1>
      <PresetChipStrip
        onCreate={() =>
          navigate({ to: "/config", search: { new: "1" } as never })
        }
      />

      <div className="mt-2 grid grid-cols-2 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.05fr)_minmax(0,1.15fr)]">
        <SpeedCards stats={stats} />
        <SlotsCard stats={stats} />
        <HostCard />

        {/* Edge to edge on phones, where the rows need the width. */}
        <Card className="col-span-full gap-0 py-0 max-md:-mx-4 max-md:rounded-none max-md:border-0 max-md:[background:none]">
          <div className="flex flex-col gap-2 px-4 pt-1 pb-3 md:flex-row md:items-center md:py-3">
            <ToggleGroup
              type="single"
              spacing={1}
              value={filter}
              onValueChange={(v) =>
                v &&
                setView({
                  status: v === "all" ? undefined : (v as typeof status),
                })
              }
              aria-label="Filter by status"
              className="tab-slide relative bg-muted p-1 max-md:w-full"
            >
              {FILTERS.map((f) => (
                <ToggleGroupItem
                  key={f.value}
                  value={f.value}
                  className="max-md:flex-auto max-md:px-2 max-[22rem]:px-1 max-[22rem]:text-xs"
                >
                  {f.label}
                </ToggleGroupItem>
              ))}
              {showAttention && (
                <ToggleGroupItem
                  value="attention"
                  aria-label={`Needs attention: ${attention}`}
                  title="Needs attention"
                  className="max-lg:px-3"
                >
                  <TriangleAlert aria-hidden="true" />
                  <span className="max-lg:hidden">Needs attention</span>
                  <Badge
                    variant="secondary"
                    className="-mr-1.5 h-5 min-w-5 justify-center bg-current/15 px-1.5 text-current tabular-nums"
                  >
                    {fmtCount(attention)}
                  </Badge>
                </ToggleGroupItem>
              )}
            </ToggleGroup>
            <div className="flex items-center gap-2 md:ml-auto md:max-w-md md:flex-1 xl:w-72 xl:flex-none">
              <InputGroup className="max-md:h-9">
                <InputGroupAddon>
                  <Search aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={searchInput}
                  type="search"
                  aria-keyshortcuts={SHORTCUTS.search.aria}
                  autoComplete="off"
                  value={search}
                  onChange={(e) => setSearch(e.currentTarget.value)}
                  placeholder="Search…"
                  aria-label="Search torrents by name"
                  // Clears the sticky header when the shortcut scrolls up to it.
                  className="scroll-mt-24"
                />
                {!search && (
                  <InputGroupAddon
                    align="inline-end"
                    aria-hidden="true"
                    className="max-md:hidden pointer-coarse:hidden"
                  >
                    <Kbd>{SHORTCUTS.search.hint}</Kbd>
                  </InputGroupAddon>
                )}
              </InputGroup>
              <NativeSelect
                aria-label="Sort by"
                value={sort.key}
                onChange={(e) =>
                  setView({ sort: e.target.value as TorrentSort })
                }
                className="w-30 shrink-0 md:w-40 xl:hidden max-md:[&>select]:h-9"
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
                className="md:size-10 xl:hidden"
                aria-label={sort.desc ? "Sort ascending" : "Sort descending"}
                onClick={() => onSort(sort.key)}
              >
                {sort.desc ? <ArrowDown /> : <ArrowUp />}
              </Button>
            </div>
          </div>

          {torrents.length === 0 ? (
            <Empty className="rounded-none border-t border-solid py-6 md:py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Files aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>
                  {!page
                    ? errorUpdatedAt
                      ? "Could not load torrents"
                      : "Loading torrents…"
                    : narrowed
                      ? "No torrents match"
                      : "No torrents yet"}
                </EmptyTitle>
                {page ? (
                  !narrowed && (
                    <EmptyDescription>
                      Add a .torrent file to start announcing.
                    </EmptyDescription>
                  )
                ) : errorUpdatedAt ? (
                  <EmptyDescription>
                    Trying again every few seconds.
                  </EmptyDescription>
                ) : null}
              </EmptyHeader>
              {page && narrowed && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setView({ status: undefined, query: undefined });
                  }}
                >
                  Clear filters
                </Button>
              )}
            </Empty>
          ) : wide ? (
            <div className="border-t">
              <Table className="table-fixed [&_td]:py-2 [&_th]:h-9">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <SortableHead
                      sortKey="name"
                      sort={sort}
                      onSort={onSort}
                      before={
                        <span className="mr-3 inline-grid w-10 place-items-center align-middle">
                          <Checkbox
                            aria-label="Select all"
                            checked={
                              selecting &&
                              (chosen.length === page?.total || "indeterminate")
                            }
                            onCheckedChange={
                              selecting ? clearSelection : selectAll
                            }
                          />
                        </span>
                      }
                    />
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
                      className="w-24 text-right"
                    />
                    <SortableHead
                      sortKey="ratio"
                      sort={sort}
                      onSort={onSort}
                      className="w-24 text-right"
                    />
                    <SortableHead
                      sortKey="upload_speed"
                      sort={sort}
                      onSort={onSort}
                      className="w-28 text-right"
                    />
                    <SortableHead
                      sortKey="download_speed"
                      sort={sort}
                      onSort={onSort}
                      className="w-28 text-right"
                    />
                    <SortableHead
                      sortKey="seeders"
                      sort={sort}
                      onSort={onSort}
                      label="Seeds / peers"
                      className="w-32 text-right"
                    />
                    <SortableHead
                      sortKey="next_announce"
                      sort={sort}
                      onSort={onSort}
                      className="w-36 text-right"
                    />
                    <TableHead className="w-16">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((t) => (
                    <TorrentRow key={t.id} {...rowProps(t)} />
                  ))}
                  {missing > 0 && (
                    <tr style={{ height: missing * ROW_PX.table }} />
                  )}
                </TableBody>
              </Table>
            </div>
          ) : (
            <ul className="divide-y border-t max-md:divide-input">
              {shown.map((t) => (
                <ListItem key={t.id} {...rowProps(t)} />
              ))}
              {missing > 0 && (
                <li
                  aria-hidden="true"
                  style={{
                    height: missing * (tablet ? ROW_PX.tablet : ROW_PX.phone),
                  }}
                />
              )}
            </ul>
          )}
          {page && page.total > items.length && items.length > 0 && (
            <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground tabular-nums md:px-5">
              {items.length} / {page.total}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setLimit(items.length + PAGE_SIZE)}
              >
                Show more
              </Button>
            </div>
          )}
        </Card>
      </div>

      {selecting && (
        <TorrentBulkBar
          torrents={chosen}
          total={page?.total ?? chosen.length}
          onSelectAll={selectAll}
          onClear={clearSelection}
        />
      )}

      <TorrentDetailSheet infoHash={selected ?? null} onClose={close} />
    </>
  );
}

/* ───────────────────────── Summary cards ───────────────────────── */

function SpeedCards({ stats }: { stats?: SeedingStatus }) {
  return (
    <>
      <SpeedCard
        up
        speed={stats?.upload_speed}
        total={stats?.uploaded}
        ratio={stats && fmtRatio(stats.uploaded, stats.size)}
        goal="Reaches target in"
        noGoal="No targets pending"
        estimate={stats?.estimates?.target}
      />
      <SpeedCard
        speed={stats?.download_speed}
        total={stats?.downloaded}
        goal="Finishes in"
        noGoal="No downloads pending"
        estimate={stats?.estimates?.download}
      />
    </>
  );
}

function SpeedCard({
  up = false,
  speed,
  total,
  ratio,
  goal,
  noGoal,
  estimate,
}: {
  up?: boolean;
  speed?: number;
  total?: number;
  ratio?: string;
  goal: string;
  noGoal: string;
  estimate?: Estimate;
}) {
  const Icon = up ? ArrowUp : ArrowDown;
  const [value, unit] = (speed == null ? "—" : fmtSpeed(speed)).split(" ");
  const { first_secs: first, all_secs: all } = estimate ?? {};
  const noWait =
    estimate?.pending === 0 ? noGoal : first === null ? "Stalled" : null;
  return (
    <Card
      variant="tinted"
      className={cn(
        "@container min-h-37.75 justify-between gap-0 py-0 whitespace-nowrap tabular-nums",
        up ? "bg-tile/40 dark:bg-success/16" : "bg-signal/16",
      )}
    >
      <div className="px-4 pt-3 max-[22rem]:px-3 @[16rem]:flex @[16rem]:justify-between">
        <div>
          <h2 className="flex items-center gap-1 text-xs font-medium">
            {/* The margin cancels the empty edge of the icon, so it lines up with the speed. */}
            <Icon
              aria-hidden="true"
              strokeWidth={2.5}
              className={cn(
                "-ml-px size-3.5",
                up ? "text-success" : "text-signal",
              )}
            />
            {up ? "Upload" : "Download"}
          </h2>
          <p className="mt-0.5 text-2xl leading-none @[16rem]:mt-1 @[16rem]:text-4xl @[16rem]:leading-none">
            {value}
            {unit && <span className="ml-1 text-base opacity-70">{unit}</span>}
          </p>
        </div>
        <dl className="mt-1 flex justify-between gap-2 text-xs @max-[9.5rem]:gap-1 @max-[9.5rem]:tracking-tight @[16rem]:mt-0 @[16rem]:flex-col @[16rem]:justify-start @[16rem]:gap-1 @[16rem]:text-right">
          <div>
            <dt className="sr-only">{up ? "Uploaded" : "Downloaded"}</dt>
            <dd>
              {total == null ? "—" : fmtBytes(total)}
              <span className="opacity-75 @max-[11.5rem]:hidden"> total</span>
            </dd>
          </div>
          {up && (
            <div className="flex gap-1 @[16rem]:justify-end">
              <dt className="opacity-75">Ratio</dt>
              <dd>{ratio ?? "—"}</dd>
            </div>
          )}
        </dl>
      </div>
      <div className="px-4 pb-3 text-xs max-[22rem]:px-3">
        {noWait ? (
          <p className="leading-tight whitespace-normal opacity-75">{noWait}</p>
        ) : (
          <>
            <h3 className="font-medium opacity-75">{goal}</h3>
            {/* The whole bar is the wait for all of them, the lit part the wait for the first. */}
            <Progress
              aria-hidden="true"
              value={first && all ? Math.max(3, (first / all) * 100) : 0}
              indicatorClassName={up ? "bg-success" : "bg-signal"}
              className="my-0.5 h-1.5 @[16rem]:my-1 @[16rem]:h-2"
            />
            <dl className="flex justify-between gap-1">
              <Wait label="First" secs={first} />
              <Wait label="All" secs={all} />
            </dl>
          </>
        )}
      </div>
    </Card>
  );
}

function Wait({ label, secs }: { label: string; secs?: number | null }) {
  return (
    <div className="flex gap-1">
      <dt className="opacity-75">{label}</dt>
      <dd className="font-semibold">
        {secs == null ? "—" : fmtDuration(secs, { rounded: true })}
      </dd>
    </div>
  );
}

function SlotsCard({ stats }: { stats?: SeedingStatus }) {
  const slots = stats?.max_active_torrents ?? 0;
  const active = stats?.active_torrents ?? 0;
  const waiting = stats?.waiting_torrents ?? 0;
  const downloading = stats?.downloading_torrents ?? 0;
  const seeding = active - downloading;
  const attention = stats?.attention_torrents ?? 0;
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
      count: stats?.stopped_torrents ?? 0,
      dot: "bg-muted-foreground/50",
    },
  ];
  return (
    <Card className="col-span-2 flex-row items-center gap-3 px-4 py-3 max-[22rem]:gap-2 max-[22rem]:px-3 md:col-span-1">
      <div className="flex w-28 shrink-0 flex-col items-center gap-2 2xl:w-36">
        <SlotsGauge
          seeding={seeding}
          downloading={downloading}
          slots={slots}
          className="w-full"
        />
        {/* Only active torrents can fail, so the count belongs to the gauge. */}
        {attention > 0 && (
          <Badge
            asChild
            variant="destructive"
            className="relative gap-1 px-2 tabular-nums transition-colors after:absolute after:-inset-2 hover:bg-destructive/28 dark:hover:bg-destructive/50"
          >
            <Link
              to="/"
              search={(s) => ({ ...s, status: "attention" as const })}
              replace
              resetScroll={false}
              title="Show torrents that need attention"
            >
              <TriangleAlert aria-hidden="true" />
              {fmtCount(attention)} failing
            </Link>
          </Badge>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <h2 className="font-medium">Active slots</h2>
        <dl className="mt-1 text-xs leading-5">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center gap-1.5">
              <dt className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", r.dot)}
                />
                {r.label}
              </dt>
              <span
                aria-hidden="true"
                className="flex-1 border-t border-dashed border-input"
              />
              <dd className="text-sm leading-5 font-semibold">
                {stats ? fmtCount(r.count) : "—"}
              </dd>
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
    return {
      value: u.used / u.total,
      detail: fmtBytes(u.used, { of: u.total }),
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
      <h2 className="font-medium max-md:sr-only">
        {limited ? "Container" : "Host"}
      </h2>
      <div className="grid flex-1 grid-cols-[1fr_1.25fr_1.2fr] content-between gap-x-3 gap-y-2 md:grid-cols-3 md:content-end">
        {rows.map((r) => (
          <div
            key={r.label}
            className="grid grid-cols-[1fr_auto] content-start items-center gap-x-1 gap-y-1.5 md:grid-cols-1 md:gap-y-1 xl:gap-y-1.5"
          >
            <p className="text-xs text-muted-foreground">{r.label}</p>
            <p className="leading-none font-semibold tabular-nums md:text-xl md:leading-none xl:text-2xl xl:leading-none">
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
            <p className="text-xs whitespace-nowrap text-muted-foreground tabular-nums max-md:col-span-2">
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
  before,
  className,
}: {
  sortKey: TorrentSort;
  sort: Sort;
  onSort: (k: TorrentSort) => void;
  label?: string;
  before?: ReactNode;
  className?: string;
}) {
  const sorted = sort.key === sortKey && sort.userSet;
  const Arrow = sort.desc ? ChevronDown : ChevronUp;
  return (
    <TableHead
      className={className}
      aria-sort={sorted ? (sort.desc ? "descending" : "ascending") : undefined}
    >
      {before}
      <Button
        type="button"
        variant="ghost"
        onClick={() => onSort(sortKey)}
        className={cn(
          "relative h-auto gap-1 rounded-sm p-0 text-xs after:absolute after:-inset-x-2 after:-inset-y-2 hover:bg-transparent",
          sorted && "text-foreground",
        )}
      >
        {label}
        {sorted && <Arrow className="size-3.5" aria-hidden="true" />}
      </Button>
    </TableHead>
  );
}

interface TorrentProps {
  t: Torrent;
  /** Its words are highlighted in the name. */
  search: string;
  onOpen: (id: string, range?: boolean) => void;
  /** Toggles it; `range` takes in every row since the last one toggled. */
  onSelect: (id: string, range?: boolean) => void;
  /** Undefined unless torrents are being selected. */
  selected?: boolean;
  // Not the preset itself: its totals change on every poll and would redraw each row.
  presetName?: string;
  presetColor?: string;
}

type SelectProps = Pick<TorrentProps, "t" | "selected" | "onSelect">;

function SelectBox({
  t,
  selected,
  onSelect,
  className,
}: SelectProps & { className?: string }) {
  return (
    <Checkbox
      checked={!!selected}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(t.id, e.shiftKey);
      }}
      aria-label={`Select ${t.name}`}
      className={className}
    />
  );
}

/** The status icon, which turns into a checkbox on hover and while torrents are being selected. */
function SelectTile(props: SelectProps) {
  const selecting = props.selected !== undefined;
  return (
    <span className="relative z-10 grid size-10 shrink-0 place-items-center">
      <span
        className={cn(
          "col-start-1 row-start-1 transition-opacity group-hover/row:opacity-0",
          selecting && "opacity-0",
        )}
      >
        <TorrentStatusIcon t={props.t} />
      </span>
      <SelectBox
        {...props}
        className={cn(
          "col-start-1 row-start-1 transition-opacity group-hover/row:opacity-100 after:-inset-2.5 focus-visible:opacity-100",
          !selecting && "opacity-0",
        )}
      />
    </span>
  );
}

function DownloadBar({ t, className }: { t: Torrent; className?: string }) {
  const progress = downloadProgress(t);
  if (progress === null) return null;
  return (
    <span className={cn("flex items-center gap-2 text-xs", className)}>
      <DownloadProgress progress={progress} className="h-2" />
      <span className="text-muted-foreground tabular-nums">
        {fmtPercent(progress)}
      </span>
    </span>
  );
}

/** Downloaded / size until the download is complete, then uploaded / size. */
function Transferred({ t }: { t: Torrent }) {
  const left = t.left ?? 0;
  // Trays, not arrows: arrows mean live speed.
  const Icon = left ? Download : Upload;
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="sr-only">
        {left ? "Downloaded" : "Uploaded"} / size:{" "}
      </span>
      {fmtBytes(left ? (t.size ?? 0) - left : t.uploaded)} / {fmtBytes(t.size)}
    </span>
  );
}

const rowState = (selected?: boolean) =>
  cn(
    "group/row pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]",
    selected !== undefined && "select-none",
    selected && "bg-accent hover:bg-accent",
  );

const quiet = (bps?: number | null) => (bps ? "" : "text-muted-foreground");

const TorrentRow = memo(function TorrentRow({
  t,
  search,
  onOpen,
  onSelect,
  selected,
  presetName,
  presetColor,
}: TorrentProps) {
  const { setDialog, dialog } = useTorrentDialog([t]);

  return (
    <>
      <TorrentRowContextMenu t={t} onDialog={setDialog} onSelect={onSelect}>
        <TableRow
          className={cn("cursor-pointer", rowState(selected))}
          onClick={(e) => onOpen(t.id, e.shiftKey)}
        >
          <TableCell>
            <div className="flex min-w-0 items-center gap-3">
              <SelectTile t={t} selected={selected} onSelect={onSelect} />
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  title={t.name}
                  className="block max-w-full truncate rounded-sm text-left font-semibold"
                >
                  <Highlight text={t.name} search={search} />
                </button>
                <div className="mt-0.5 flex items-center gap-3">
                  <PresetPill color={presetColor} name={presetName} />
                  <DownloadBar t={t} className="w-32" />
                </div>
              </div>
            </div>
          </TableCell>
          <TableCell>
            <TorrentStatusBadge t={t} />
          </TableCell>
          <TableCell className="text-right tabular-nums">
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
          <TableCell className="text-right tabular-nums">
            {fmtCount(t.seeders)} / {fmtCount(t.leechers)}
          </TableCell>
          <TableCell className="text-right tabular-nums">
            <NextAnnounce t={t} bar />
          </TableCell>
          <TableCell
            className={cn(
              "text-right",
              selected !== undefined && "[&>*]:invisible",
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <TorrentActionsKebab
              t={t}
              onDialog={setDialog}
              onSelect={onSelect}
            />
          </TableCell>
        </TableRow>
      </TorrentRowContextMenu>
      {dialog}
    </>
  );
});

function Speed({ t, direction }: { t: Torrent; direction: "up" | "down" }) {
  const up = direction === "up";
  const Icon = up ? ArrowUp : ArrowDown;
  const speed = up ? t.upload_speed : t.download_speed;
  return (
    <span className={cn("inline-flex items-center gap-1", quiet(speed))}>
      <Icon
        aria-label={up ? "Upload" : "Download"}
        className={cn("size-3.5", up ? "text-success" : "text-signal")}
      />
      {fmtSpeed(speed)}
    </span>
  );
}

function Swarm({ t, className }: { t: Torrent; className?: string }) {
  if (t.seeders == null) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-muted-foreground",
        className,
      )}
    >
      <Users className="size-3.5" aria-hidden="true" />
      <span className="sr-only">Seeds / peers: </span>
      {fmtCount(t.seeders)} / {fmtCount(t.leechers)}
    </span>
  );
}

/** The overlay makes the whole row tappable without nesting the menu in a button. */
function NameButton({
  t,
  search,
  onOpen,
}: Pick<TorrentProps, "t" | "search" | "onOpen">) {
  return (
    <button
      type="button"
      onClick={(e) => onOpen(t.id, e.shiftKey)}
      className="line-clamp-1 w-full min-w-0 flex-1 text-left font-semibold break-words max-md:break-all md:line-clamp-2 outline-none after:absolute after:inset-0 after:-outline-offset-2 after:outline-ring focus-visible:after:outline-2"
    >
      <Highlight text={t.name} search={search} />
    </button>
  );
}

/** Three lines. Running torrents show live speeds where the others say why they wait. */
const PhoneItem = memo(function PhoneItem({
  t,
  search,
  onOpen,
  onSelect,
  selected,
  presetName,
  presetColor,
}: TorrentProps) {
  const { tone, label, Icon } = describe(t);
  const progress = downloadProgress(t);
  const hold = useLongPress(() => onSelect(t.id), selected === undefined);
  return (
    <li
      {...hold}
      style={{ containIntrinsicSize: `auto ${ROW_PX.phone}px` }}
      className={cn(
        "relative px-4 py-2.5 [content-visibility:auto] active:bg-muted/60",
        rowState(selected),
      )}
    >
      <div className="flex items-center gap-2">
        <NameButton t={t} search={search} onOpen={onOpen} />
        <div className="relative z-10 -my-2 -mr-2">
          {selected === undefined ? (
            <TorrentActions t={t} onSelect={onSelect} />
          ) : (
            <span className="grid size-9 place-items-center">
              <SelectBox t={t} selected={selected} onSelect={onSelect} />
            </span>
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center gap-x-3 text-xs whitespace-nowrap tabular-nums">
        {isActive(t) && !t.tracker_failing ? (
          <>
            <span className="sr-only">{label}</span>
            {t.state === "downloading" && <Speed t={t} direction="down" />}
            <Speed t={t} direction="up" />
          </>
        ) : (
          <span className="inline-flex items-center gap-1">
            <Icon className={cn("size-3.5", TONE[tone])} aria-hidden="true" />
            {label}
          </span>
        )}
        <PresetPill color={presetColor} name={presetName} className="min-w-0" />
        <NextAnnounce t={t} className="ml-auto shrink-0" />
      </div>
      <div className="mt-1.5 flex items-center gap-x-2.5 text-xs whitespace-nowrap tabular-nums">
        <Transferred t={t} />
        <RatioBadge t={t} />
        <Swarm t={t} className="ml-auto" />
      </div>
      {progress !== null && (
        <DownloadProgress
          progress={progress}
          className="absolute inset-x-0 bottom-0 h-0.75 rounded-none"
        />
      )}
    </li>
  );
});

/** Two lines in fixed columns, so each figure lines up down the list. */
const TabletItem = memo(function TabletItem({
  t,
  search,
  onOpen,
  onSelect,
  selected,
  presetName,
  presetColor,
}: TorrentProps) {
  const hold = useLongPress(() => onSelect(t.id), selected === undefined);
  return (
    <li
      {...hold}
      style={{ containIntrinsicSize: `auto ${ROW_PX.tablet}px` }}
      className={cn(
        "relative grid grid-cols-[2.5rem_minmax(0,1fr)_9rem_6rem_5.5rem_2.25rem] items-center gap-x-3 px-5 py-3 text-xs whitespace-nowrap tabular-nums transition-colors [content-visibility:auto] hover:bg-muted/60 lg:gap-x-6",
        rowState(selected),
      )}
    >
      <SelectTile t={t} selected={selected} onSelect={onSelect} />
      <div className="min-w-0 text-sm whitespace-normal">
        <NameButton t={t} search={search} onOpen={onOpen} />
        <div className="mt-0.5 flex min-w-0 items-center gap-x-3 text-xs text-muted-foreground tabular-nums">
          <span className="shrink-0">{describe(t).label}</span>
          <PresetPill
            color={presetColor}
            name={presetName}
            className="min-w-0"
          />
        </div>
      </div>
      <div className="grid gap-1">
        <Transferred t={t} />
        <div className="flex items-center gap-2">
          <RatioBadge t={t} />
          <DownloadBar t={t} className="min-w-0 flex-1" />
        </div>
      </div>
      <div className="grid gap-1.5">
        {isActive(t) && <Speed t={t} direction="up" />}
        {t.state === "downloading" && <Speed t={t} direction="down" />}
      </div>
      <div className="grid justify-items-end gap-1.5">
        <NextAnnounce t={t} />
        <Swarm t={t} />
      </div>
      <div
        className={cn("relative z-10", selected !== undefined && "invisible")}
      >
        <TorrentActions t={t} onSelect={onSelect} />
      </div>
    </li>
  );
});
