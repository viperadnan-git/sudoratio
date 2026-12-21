import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, X } from "lucide-react";
import {
  memo,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { DownloadProgress } from "@/components/download-progress";
import { NextAnnounce } from "@/components/next-announce";
import { PresetPill } from "@/components/preset-pill";
import { RatioBadge } from "@/components/ratio-badge";
import { TorrentActions, useTorrentDialog } from "@/components/torrent-actions";
import { TorrentStatusBadge } from "@/components/torrent-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { useLast } from "@/hooks/use-last";
import { useMediaQuery } from "@/hooks/use-media-query";
import { previousSuccesses, sinceLast } from "@/lib/announces";
import { labelOf, pinnedClient } from "@/lib/clients";
import { fmtEta, secondsLeft } from "@/lib/eta";
import {
  downloadProgress,
  fmtBytes,
  fmtDuration,
  fmtPercent,
  fmtRatio,
  fmtRelativeTime,
  fmtSpeed,
} from "@/lib/format";
import {
  usePresets,
  useProfiles,
  useTorrent,
  useTorrentAnnounces,
} from "@/lib/queries";
import { torrentRatio } from "@/lib/ratio";
import type { AnnounceTrace, Preset, Torrent } from "@/lib/types";

interface Props {
  infoHash: string | null;
  onClose: () => void;
}

export function TorrentDetailSheet({ infoHash, onClose }: Props) {
  const shown = useLast(infoHash);
  const wide = useMediaQuery("(min-width: 40rem)");
  return (
    <Drawer
      autoFocus
      direction={wide ? "right" : "bottom"}
      handleOnly={wide}
      open={!!infoHash}
      onOpenChange={(v) => !v && onClose()}
    >
      <DrawerContent>
        {shown && (
          <TorrentDetail key={shown} infoHash={shown} onClose={onClose} />
        )}
      </DrawerContent>
    </Drawer>
  );
}

function TorrentDetail({
  infoHash,
  onClose,
}: {
  infoHash: string;
  onClose: () => void;
}) {
  const torrent = useTorrent(infoHash);
  const presets = usePresets();
  const scroller = useRef<HTMLDivElement>(null);
  const t = torrent.data;
  const preset = t
    ? (presets.data?.find((p) => p.id === t.preset_id) ?? null)
    : null;

  return (
    <>
      <DrawerHeader className="flex-row items-start gap-2 pb-4">
        <div className="min-w-0 flex-1">
          <DrawerTitle className="break-words">
            {t?.name ?? (torrent.isLoading ? "Loading…" : "Torrent not found")}
          </DrawerTitle>
          <DrawerDescription asChild>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              {t && <TorrentStatusBadge t={t} />}
              {preset && (
                <Link
                  to="/config"
                  search={{ preset: preset.id }}
                  title="Open preset settings"
                  className="rounded-sm underline-offset-4 hover:underline"
                >
                  <PresetPill color={preset.color} name={preset.name} />
                </Link>
              )}
              {t && t.state !== "downloading" && (
                <span className="text-xs tabular-nums">{fmtBytes(t.size)}</span>
              )}
              {t?.download_before_seed && (
                <span className="text-xs">Downloads first</span>
              )}
            </div>
          </DrawerDescription>
        </div>
        {/* Centres the buttons on the title's first line. */}
        <div className="-mt-1.5 -mr-1.5 flex gap-1">
          {t && <TorrentActions t={t} />}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X />
          </Button>
        </div>
      </DrawerHeader>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-fade px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        {t && (
          <div className="space-y-7">
            <Goal t={t} preset={preset} />
            <Metrics t={t} />
            <ClientSection t={t} preset={preset} />
            {t.info_hash && (
              <section>
                <SectionTitle>Info hash</SectionTitle>
                <div className="mt-2 flex items-center gap-2 rounded-2xl bg-muted py-1.5 pr-1.5 pl-4">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs">
                    {t.info_hash}
                  </code>
                  <CopyButton value={t.info_hash} label="info hash" />
                </div>
              </section>
            )}
            <Trackers t={t} />
            <Announces infoHash={infoHash} scroller={scroller} />
          </div>
        )}
      </div>
    </>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-base font-medium">{children}</h3>;
}

function ClientSection({ t, preset }: { t: Torrent; preset: Preset | null }) {
  const { data: profiles } = useProfiles();
  const { setDialog, dialog } = useTorrentDialog([t]);
  if (!t.client) return null;
  const own = t.own_client;
  const missing = own && profiles && !profiles.some((p) => p.id === own);
  const source = missing
    ? `Stands in for ${own}, which is unavailable`
    : own
      ? "Chosen for this torrent"
      : pinnedClient(preset ?? undefined, profiles)
        ? `From the preset ${preset?.name}`
        : "The default client";
  return (
    <section>
      <SectionTitle>Client</SectionTitle>
      <div className="mt-2 flex items-center gap-2 rounded-2xl bg-muted py-2 pr-2 pl-4">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium tabular-nums">
            {labelOf(t.client, profiles)}
          </p>
          <p className="text-xs text-muted-foreground">{source}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setDialog("client")}>
          Change
        </Button>
      </div>
      {dialog}
    </section>
  );
}

/* ───────────────────────────── progress ─────────────────────────── */

/** Progress to what the torrent is working on: the download, then the ratio target. */
function Goal({ t, preset }: { t: Torrent; preset: Preset | null }) {
  const downloaded = downloadProgress(t);
  if (downloaded !== null) {
    return (
      <section>
        <p className="text-4xl leading-none">{fmtPercent(downloaded)}</p>
        <GoalCaption t={t} target={-1}>
          {fmtBytes((t.size ?? 0) - (t.left ?? 0))} / {fmtBytes(t.size)}
        </GoalCaption>
        <DownloadProgress progress={downloaded} className="mt-4 h-5" />
      </section>
    );
  }
  const target = preset?.policy.upload_ratio_target ?? -1;
  const ratio = torrentRatio(t);
  return (
    <section>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <p className="text-4xl leading-none tabular-nums">
          {fmtRatio(t.uploaded, t.size)}
          {target > 0 && (
            <span className="text-xl text-muted-foreground"> / {target}</span>
          )}
        </p>
        <RatioBadge t={t} explain />
      </div>
      <GoalCaption t={t} target={target}>
        {target > 0 ? "Ratio / target" : "Ratio"}
      </GoalCaption>
      {target > 0 && (
        <Progress
          className="mt-4 h-5"
          value={Math.min(1, ratio / target) * 100}
          indicatorClassName="bg-success"
          aria-label="Ratio target reached"
          aria-valuetext={`${fmtRatio(t.uploaded, t.size)} of ${target}`}
        />
      )}
    </section>
  );
}

/** What the bar below measures, and when it fills up. */
function GoalCaption({
  t,
  target,
  children,
}: {
  t: Torrent;
  target: number;
  children: React.ReactNode;
}) {
  const left = secondsLeft(t, target);
  const downloading = t.state === "downloading";
  return (
    <p className="mt-2 flex flex-wrap justify-between gap-x-4 text-muted-foreground tabular-nums">
      <span>{children}</span>
      {left !== null && (
        <span>
          {left === 0
            ? downloading
              ? "Done"
              : "Target reached"
            : left === Infinity
              ? "Stalled"
              : `${downloading ? "Done" : "Target"} in ${fmtEta(left)}`}
        </span>
      )}
    </p>
  );
}

/* ───────────────────────────── metrics ─────────────────────────── */

function Metrics({ t }: { t: Torrent }) {
  const interval = t.announce_interval
    ? `${fmtDuration(t.announce_interval)}${t.min_announce_interval ? ` / ${fmtDuration(t.min_announce_interval)}` : ""}`
    : "—";

  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 tabular-nums sm:grid-cols-4">
      <Metric label="Upload speed">
        <ArrowUp className="size-4 text-success" aria-hidden="true" />
        {fmtSpeed(t.upload_speed)}
      </Metric>
      <Metric label="Download speed">
        <ArrowDown className="size-4 text-signal" aria-hidden="true" />
        {fmtSpeed(t.download_speed)}
      </Metric>
      <Metric label="Uploaded">{fmtBytes(t.uploaded)}</Metric>
      <Metric label="Downloaded">{fmtBytes(t.downloaded)}</Metric>
      <Metric label="Seeders">{t.seeders ?? "—"}</Metric>
      <Metric label="Leechers">{t.leechers ?? "—"}</Metric>
      <Metric label="Next announce">
        <NextAnnounce t={t} bar className="items-start" />
      </Metric>
      <Metric label="Interval / minimum">{interval}</Metric>
      {/* A download shows this above; otherwise it was stopped part way. */}
      {t.state !== "downloading" && !!t.left && (
        <Metric label="Left to download">{fmtBytes(t.left)}</Metric>
      )}
    </dl>
  );
}

function Metric({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex items-center gap-1 font-medium">{children}</dd>
    </div>
  );
}

/* ───────────────────────────── trackers ────────────────────────── */

/** The tracker in use; the rest are a tap away. */
function Trackers({ t }: { t: Torrent }) {
  const tiers = t.trackers.tiers;
  const current = t.current_tracker ?? tiers.flat()[0];
  const others = tiers
    .map((urls, i) => ({
      tier: i + 1,
      urls: urls.filter((url) => url !== current),
    }))
    .filter(({ urls }) => urls.length > 0);
  const count = others.reduce((n, { urls }) => n + urls.length, 0);
  return (
    <section>
      <SectionTitle>{count > 0 ? "Current tracker" : "Tracker"}</SectionTitle>
      {!current ? (
        <p className="mt-2 text-muted-foreground">No HTTP trackers</p>
      ) : (
        <Collapsible className="mt-2 overflow-hidden rounded-2xl bg-muted">
          <TrackerUrl url={current} />
          {count > 0 && (
            <>
              <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between border-t px-4 text-left text-muted-foreground transition-colors hover:bg-accent -outline-offset-2">
                {count} more
                <ChevronDown
                  aria-hidden="true"
                  className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                {others.map(({ tier, urls }) => (
                  <div key={tier} className="border-t">
                    {tiers.length > 1 && (
                      <p className="px-4 pt-2 text-xs text-muted-foreground">
                        Tier {tier}
                      </p>
                    )}
                    <ul className="divide-y">
                      {urls.map((url) => (
                        <li key={url}>
                          <TrackerUrl url={url} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </CollapsibleContent>
            </>
          )}
        </Collapsible>
      )}
    </section>
  );
}

function TrackerUrl({ url }: { url: string }) {
  return (
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-4">
      <code className="min-w-0 flex-1 font-mono text-xs break-all">{url}</code>
      <CopyButton value={url} label="tracker URL" />
    </div>
  );
}

/* ───────────────────────────── announces ─────────────────────────── */

function Announces({
  infoHash,
  scroller,
}: {
  infoHash: string;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  const { items, total, history } = useTorrentAnnounces(infoHash);
  const { fetchNextPage, hasNextPage, isFetching, isError } = history;
  const end = useRef<HTMLDivElement>(null);
  const previous = useMemo(() => previousSuccesses(items), [items]);
  const canLoad = hasNextPage && !isFetching && !isError;

  // Observing again after each page reports at once if the end is still in reach,
  // so a short page can't leave the list stuck.
  useEffect(() => {
    if (!canLoad || !end.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && fetchNextPage(),
      { root: scroller.current, rootMargin: "0px 0px 600px" },
    );
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [canLoad, fetchNextPage, scroller]);

  return (
    <section>
      <div className="flex items-baseline justify-between">
        <SectionTitle>Announces</SectionTitle>
        <span className="text-muted-foreground tabular-nums">{total}</span>
      </div>

      {items.length > 0 ? (
        <ul
          aria-busy={isFetching}
          className="mt-2 divide-y max-sm:-mx-5 max-sm:border-y sm:overflow-hidden sm:rounded-2xl sm:bg-muted"
        >
          {items.map((a, i) => (
            <AnnounceLine
              key={a.seq}
              a={a}
              prev={previous[i]}
              ago={fmtRelativeTime(a.announced_at)}
              prevAgo={fmtRelativeTime(previous[i]?.announced_at)}
            />
          ))}
        </ul>
      ) : (
        !isError && (
          <p className="mt-2 text-muted-foreground">
            {history.isLoading ? "Loading announces…" : "No announces yet"}
          </p>
        )
      )}

      {isError ? (
        <div className="mt-3 flex items-center justify-between gap-3 text-muted-foreground">
          Could not load announces
          <Button
            variant="secondary"
            size="sm"
            disabled={isFetching}
            onClick={() => (items.length ? fetchNextPage() : history.refetch())}
          >
            Try again
          </Button>
        </div>
      ) : (
        hasNextPage && (
          <div ref={end} className="grid h-12 place-items-center">
            <Spinner aria-label="Loading older announces" />
          </div>
        )
      )}
    </section>
  );
}

const EVENT_LABEL: Record<AnnounceTrace["event"], string> = {
  none: "Update",
  started: "Started",
  stopped: "Stopped",
  completed: "Completed",
};

/** Times come in as text, so a row redraws only when what it shows changes. */
const AnnounceLine = memo(function AnnounceLine({
  a,
  prev,
  ago,
  prevAgo,
}: {
  a: AnnounceTrace;
  /** The last successful announce before this one, once loaded. */
  prev?: AnnounceTrace;
  ago: string;
  prevAgo: string;
}) {
  const params = a.request.params;
  const up = sinceLast(a, prev, "uploaded");
  const down = sinceLast(a, prev, "downloaded");
  const left = sinceLast(a, prev, "left");

  return (
    <Collapsible asChild>
      <li className="[contain-intrinsic-size:auto_52px] [content-visibility:auto]">
        <CollapsibleTrigger className="group flex min-h-13 w-full items-center gap-3 px-5 py-2 sm:px-4 text-left transition-colors hover:bg-accent -outline-offset-2">
          <Badge variant={a.success ? "success" : "destructive"}>
            {a.success ? (
              <Check aria-label="Succeeded" />
            ) : (
              <X aria-label="Failed" />
            )}
            {EVENT_LABEL[a.event]}
          </Badge>
          {a.success ? (
            <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-muted-foreground tabular-nums">
              {!!up.bytes && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <ArrowUp
                    aria-label="Uploaded since last"
                    className="size-3.5 text-success"
                  />
                  {fmtChange(up.bytes)}
                </span>
              )}
              {!!down.bytes && (
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <ArrowDown
                    aria-label="Downloaded since last"
                    className="size-3.5 text-signal"
                  />
                  {fmtChange(down.bytes)}
                </span>
              )}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {a.error_message ?? a.error_code ?? "Failed"}
            </span>
          )}
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {ago}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>

        <CollapsibleContent className="space-y-5 border-t px-5 py-4 sm:px-4">
          {(a.error_code || a.error_message) && (
            <p className="rounded-lg bg-destructive/14 px-3 py-2 break-words text-destructive">
              {[a.error_code, a.error_message].filter(Boolean).join(": ")}
            </p>
          )}

          <div>
            <h4 className="mb-1.5 font-medium">Transfer</h4>
            <table className="w-full text-right tabular-nums [&_td]:py-0.5 [&_th]:font-normal [&_th]:text-muted-foreground">
              <thead className="text-xs">
                <tr>
                  <td />
                  <th scope="col">Speed</th>
                  <th scope="col">Since last</th>
                  <th scope="col">Total</th>
                </tr>
              </thead>
              <tbody>
                <TransferRow
                  label="Uploaded"
                  since={up}
                  total={params.uploaded}
                />
                <TransferRow
                  label="Downloaded"
                  since={down}
                  total={params.downloaded}
                />
                <TransferRow
                  label="Left"
                  since={{ ...left, speed: null }}
                  total={params.left}
                />
              </tbody>
            </table>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {prev
                ? `Previous successful announce: ${prevAgo}`
                : "No earlier successful announce to compare with"}
            </p>
          </div>

          <DetailGroup title="Request">
            <DetailRow label="Port">{params.port}</DetailRow>
            <DetailRow label="Tracker">#{a.tracker_index}</DetailRow>
            <DetailRow label="Method">
              {a.request.method.toUpperCase()} {a.request.protocol}
            </DetailRow>
            <DetailRow label="URL">
              <Code>{a.request.url}</Code>
            </DetailRow>
            {a.request.headers.map((h) => (
              <DetailRow key={h.name} label={h.name}>
                <Code>{h.value}</Code>
              </DetailRow>
            ))}
          </DetailGroup>

          <DetailGroup title="Response">
            <DetailRow label="Status">
              {a.response.status > 0
                ? a.response.status
                : a.success
                  ? "OK"
                  : "No response"}
            </DetailRow>
          </DetailGroup>
          <pre className="overflow-x-auto rounded-lg bg-muted p-3 sm:bg-card font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
            {JSON.stringify(a.response.body, null, 2)}
          </pre>
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
});

function fmtChange(bytes: number | null): string {
  if (bytes === null) return "—";
  if (bytes === 0) return fmtBytes(0);
  return `${bytes > 0 ? "+" : "−"}${fmtBytes(Math.abs(bytes))}`;
}

function TransferRow({
  label,
  since,
  total,
}: {
  label: string;
  since: ReturnType<typeof sinceLast>;
  total: number;
}) {
  return (
    <tr>
      <th scope="row" className="text-left">
        {label}
      </th>
      <td>{since.speed === null ? "—" : fmtSpeed(since.speed)}</td>
      <td>{fmtChange(since.bytes)}</td>
      <td>{fmtBytes(total)}</td>
    </tr>
  );
}

function Code({ children }: { children: string }) {
  return <code className="font-mono text-xs break-all">{children}</code>;
}

function DetailGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h4 className="mb-1.5 font-medium">{title}</h4>
      <dl className="space-y-1">{children}</dl>
    </div>
  );
}

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3">
      <dt className="truncate text-muted-foreground" title={label}>
        {label}
      </dt>
      <dd className="min-w-0 tabular-nums">{children}</dd>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(t);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast.success(`Copied ${label}`);
        } catch {
          toast.error(`Could not copy the ${label}`);
        }
      }}
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check /> : <Copy />}
    </Button>
  );
}
