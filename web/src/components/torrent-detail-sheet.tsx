import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { NextAnnounce } from "@/components/next-announce";
import { PresetPill } from "@/components/preset-pill";
import { RatioBadge } from "@/components/ratio-badge";
import { TorrentActions } from "@/components/torrent-actions";
import { TorrentStatusBadge } from "@/components/torrent-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useLast } from "@/hooks/use-last";
import {
  downloadProgress,
  fmtBytes,
  fmtDuration,
  fmtRatio,
  fmtRelativeTime,
  fmtSpeed,
} from "@/lib/format";
import { usePresets, useTorrent, useTorrentAnnounces } from "@/lib/queries";
import type {
  AnnouncesPage,
  AnnounceTrace,
  Preset,
  Torrent,
} from "@/lib/types";

interface Props {
  infoHash: string | null;
  onClose: () => void;
}

const ANNOUNCES_PAGE_SIZE = 25;

export function TorrentDetailSheet({ infoHash, onClose }: Props) {
  const shown = useLast(infoHash);
  return (
    <Sheet open={!!infoHash} onOpenChange={(v) => !v && onClose()}>
      <SheetContent showCloseButton={false}>
        {shown && (
          <TorrentDetail key={shown} infoHash={shown} onClose={onClose} />
        )}
      </SheetContent>
    </Sheet>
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
  const [page, setPage] = useState(0);
  const announces = useTorrentAnnounces(
    infoHash,
    ANNOUNCES_PAGE_SIZE,
    page * ANNOUNCES_PAGE_SIZE,
  );
  const t = torrent.data;
  const preset = t
    ? (presets.data?.find((p) => p.id === t.preset_id) ?? null)
    : null;

  return (
    <>
      <SheetHeader className="flex-row items-start gap-2 pb-4">
        <div className="min-w-0 flex-1">
          <SheetTitle className="break-words">
            {t?.name ?? (torrent.isLoading ? "Loading…" : "Torrent not found")}
          </SheetTitle>
          <SheetDescription asChild>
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
              {t?.download_before_seed && (
                <span className="text-xs">Downloads first</span>
              )}
            </div>
          </SheetDescription>
        </div>
        {t && <TorrentActions t={t} />}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Close"
        >
          <X />
        </Button>
      </SheetHeader>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-fade px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {t && (
          <div className="space-y-7">
            <Goal t={t} preset={preset} />
            <Metrics t={t} preset={preset} />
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
            <Trackers tiers={t.trackers.tiers} />
            <Announces
              page={announces.data ?? null}
              pageIndex={page}
              pageSize={ANNOUNCES_PAGE_SIZE}
              onPageChange={setPage}
              isLoading={announces.isLoading}
              isFetching={announces.isFetching}
            />
          </div>
        )}
      </div>
    </>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-base font-medium">{children}</h3>;
}

/* ───────────────────────────── progress ─────────────────────────── */

/** Progress to what the torrent is working on: the download, then the ratio target. */
function Goal({ t, preset }: { t: Torrent; preset: Preset | null }) {
  const downloaded = downloadProgress(t);
  if (downloaded !== null) {
    const percent = `${Math.floor(downloaded * 100)}%`;
    return (
      <section>
        <p className="text-6xl leading-none">{percent}</p>
        <p className="mt-2 text-muted-foreground tabular-nums">
          {fmtBytes(t.left)} left of {fmtBytes(t.size)}
        </p>
        <Progress
          className="mt-4 h-8"
          value={downloaded * 100}
          indicatorClassName="bg-signal"
          aria-label="Downloaded"
          aria-valuetext={percent}
        />
      </section>
    );
  }
  const target = preset?.policy.upload_ratio_target ?? -1;
  const ratio = t.size ? (t.uploaded ?? 0) / t.size : 0;
  return (
    <section>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <p className="text-6xl leading-none">{fmtRatio(t.uploaded, t.size)}</p>
        <RatioBadge t={t} explain />
      </div>
      <p className="mt-2 text-muted-foreground tabular-nums">
        {target > 0 ? `Ratio, target ${target}` : "Ratio, no target"}
      </p>
      {target > 0 && (
        <Progress
          className="mt-4 h-8"
          value={Math.min(1, ratio / target) * 100}
          indicatorClassName="bg-success"
          aria-label="Ratio target reached"
          aria-valuetext={`${fmtRatio(t.uploaded, t.size)} of ${target}`}
        />
      )}
    </section>
  );
}

/* ───────────────────────────── metrics ─────────────────────────── */

function timeLeft(t: Torrent, preset: Preset | null): string {
  if (t.state === "downloading") {
    const left = t.left ?? 0;
    if (left <= 0) return "—";
    return t.download_speed ? fmtDuration(left / t.download_speed) : "∞";
  }
  const target = preset?.policy.upload_ratio_target ?? -1;
  const size = t.size ?? 0;
  if (t.state !== "seeding" || target <= 0 || size <= 0) return "—";
  const remaining = target * size - (t.uploaded ?? 0);
  if (remaining <= 0) return "Reached";
  return t.upload_speed ? fmtDuration(remaining / t.upload_speed) : "∞";
}

function Metrics({ t, preset }: { t: Torrent; preset: Preset | null }) {
  const interval = t.announce_interval
    ? `${fmtDuration(t.announce_interval)}${t.min_announce_interval ? `, min ${fmtDuration(t.min_announce_interval)}` : ""}`
    : "—";

  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 tabular-nums sm:grid-cols-3">
      <Metric label="Upload speed">
        <ArrowUp className="size-4 text-success" aria-hidden="true" />
        {fmtSpeed(t.upload_speed)}
      </Metric>
      <Metric label="Download speed">
        <ArrowDown className="size-4 text-signal" aria-hidden="true" />
        {fmtSpeed(t.download_speed)}
      </Metric>
      <Metric
        label={t.state === "downloading" ? "Download done in" : "Target in"}
      >
        {timeLeft(t, preset)}
      </Metric>
      <Metric label="Uploaded">{fmtBytes(t.uploaded)}</Metric>
      <Metric label="Downloaded">{fmtBytes(t.downloaded)}</Metric>
      <Metric label="Size">{fmtBytes(t.size)}</Metric>
      <Metric label="Seeders">{t.seeders ?? "—"}</Metric>
      <Metric label="Leechers">{t.leechers ?? "—"}</Metric>
      <Metric label="Left">{fmtBytes(t.left)}</Metric>
      <Metric label="Next announce">
        <NextAnnounce t={t} bar className="items-start" />
      </Metric>
      <Metric label="Announce interval">{interval}</Metric>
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
      <dd className="mt-1 flex items-center gap-1 text-base font-medium">
        {children}
      </dd>
    </div>
  );
}

/* ───────────────────────────── trackers ────────────────────────── */

function Trackers({ tiers }: { tiers: string[][] | undefined }) {
  const groups = (tiers ?? []).filter((t) => t.length > 0);
  return (
    <section>
      <SectionTitle>Trackers</SectionTitle>
      {groups.length === 0 ? (
        <p className="mt-2 text-muted-foreground">No HTTP trackers</p>
      ) : (
        groups.map((tier, ti) => (
          <div key={tier.join("|")} className="mt-2">
            {groups.length > 1 && (
              <p className="mb-1 text-xs text-muted-foreground">
                Tier {ti + 1}
              </p>
            )}
            <ul className="divide-y rounded-2xl bg-muted px-4">
              {tier.map((url) => (
                <li key={url} className="py-3 font-mono text-xs break-all">
                  {url}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

/* ───────────────────────────── announces ─────────────────────────── */

function Announces({
  page,
  pageIndex,
  pageSize,
  onPageChange,
  isLoading,
  isFetching,
}: {
  page: AnnouncesPage | null;
  pageIndex: number;
  pageSize: number;
  onPageChange: (next: number) => void;
  isLoading: boolean;
  isFetching: boolean;
}) {
  // Server already returns newest-first; `items[i+1]` is the next-older entry for deltas.
  const items = page?.items ?? [];
  const total = page?.total ?? 0;
  const start = pageIndex * pageSize;
  const end = Math.min(start + items.length, total);

  return (
    <section>
      <div className="flex items-baseline justify-between">
        <SectionTitle>Announces</SectionTitle>
        <span className="text-muted-foreground tabular-nums">{total}</span>
      </div>

      {items.length === 0 ? (
        <p className="mt-2 text-muted-foreground">
          {isLoading ? "Loading announces…" : "No announces yet"}
        </p>
      ) : (
        <ul className="mt-2 divide-y max-sm:-mx-5 max-sm:border-y sm:overflow-hidden sm:rounded-2xl sm:bg-muted">
          {items.map((a, i) => (
            <AnnounceLine
              key={`${a.announced_at}-${a.tracker_index}-${a.event}`}
              a={a}
              prev={items[i + 1]}
            />
          ))}
        </ul>
      )}

      {total > pageSize && (
        <div className="mt-3 flex items-center justify-end gap-2 text-muted-foreground tabular-nums">
          <span className="mr-auto">
            {start + 1}–{end} of {total}
          </span>
          <Button
            variant="secondary"
            size="icon-sm"
            onClick={() => onPageChange(pageIndex - 1)}
            disabled={pageIndex === 0 || isFetching}
            aria-label="Newer announces"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="secondary"
            size="icon-sm"
            onClick={() => onPageChange(pageIndex + 1)}
            disabled={end >= total || isFetching}
            aria-label="Older announces"
          >
            <ChevronRight />
          </Button>
        </div>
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

function AnnounceLine({ a, prev }: { a: AnnounceTrace; prev?: AnnounceTrace }) {
  // Deltas vs previous announce. For up/down we show the *rate* (bytes/sec)
  // computed as Δbytes / Δt; for `left` we keep the raw byte delta since it
  // reflects download progress, not a sustained speed.
  const params = a.request.params;
  const before = prev?.request.params;
  const dtSec =
    prev && a.announced_at > prev.announced_at
      ? (a.announced_at - prev.announced_at) / 1000
      : null;
  const rate = (key: "uploaded" | "downloaded") =>
    before && dtSec
      ? signed((params[key] - before[key]) / dtSec, fmtSpeed)
      : "";

  return (
    <Collapsible asChild>
      <li>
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
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <ArrowUp
                  aria-label="Uploaded"
                  className="size-3.5 text-success"
                />
                {fmtBytes(params.uploaded)}
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <ArrowDown
                  aria-label="Downloaded"
                  className="size-3.5 text-signal"
                />
                {fmtBytes(params.downloaded)}
              </span>
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-muted-foreground">
              {a.error_message ?? a.error_code ?? "Failed"}
            </span>
          )}
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {fmtRelativeTime(a.announced_at)}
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

          <DetailGroup title="Reported">
            <DetailRow label="Uploaded">
              {fmtBytes(params.uploaded)} <Delta>{rate("uploaded")}</Delta>
            </DetailRow>
            <DetailRow label="Downloaded">
              {fmtBytes(params.downloaded)} <Delta>{rate("downloaded")}</Delta>
            </DetailRow>
            <DetailRow label="Left">
              {fmtBytes(params.left)}{" "}
              <Delta>
                {before ? signed(params.left - before.left, fmtBytes) : ""}
              </Delta>
            </DetailRow>
            <DetailRow label="Port">{params.port}</DetailRow>
          </DetailGroup>

          <DetailGroup title="Request">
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
}

function signed(n: number, fmt: (n: number) => string): string {
  if (n === 0) return "";
  return `${n > 0 ? "+" : "−"}${fmt(Math.abs(n))}`;
}

function Delta({ children }: { children: string }) {
  return <span className="text-muted-foreground">{children}</span>;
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
