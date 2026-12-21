import { Fingerprint, Pause, Play, Radio, Tag, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect } from "react";

import { useTorrentDialog } from "@/components/torrent-actions";
import { Button } from "@/components/ui/button";
import { isActive } from "@/lib/format";
import { useReportedAction } from "@/lib/torrent-action";
import type { Torrent } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Takes the place of the phone tab bar, or floats below the list, while torrents are selected. */
export function TorrentBulkBar({
  torrents,
  total,
  onSelectAll,
  onClear,
}: {
  torrents: Torrent[];
  /** Every torrent in the current view, loaded or not. */
  total: number;
  onSelectAll: () => void;
  onClear: () => void;
}) {
  const { setDialog, dialog } = useTorrentDialog(torrents);
  const { run, isPending } = useReportedAction();
  const running = torrents.filter((t) => t.state !== "stopped");
  const stopped = torrents.filter((t) => t.state === "stopped");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open menu or dialog takes Escape first.
      if (e.key === "Escape" && !e.defaultPrevented) onClear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClear]);

  const action = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    enabled = true,
    className?: string,
  ) => (
    <Button
      variant="ghost"
      disabled={!enabled || isPending}
      onClick={onClick}
      className={cn(
        "h-14 min-w-0 flex-auto flex-col gap-1 rounded-2xl px-0 text-xs md:h-10 md:flex-none md:flex-row md:gap-1.5 md:rounded-full md:px-2 md:text-sm lg:px-3 [&_svg]:size-5 md:[&_svg]:size-4",
        className,
      )}
    >
      {icon}
      {label}
    </Button>
  );

  return (
    <>
      {/* The bar is taller than the tab bar, so the last rows need more room to clear it. */}
      <div aria-hidden="true" className="h-12 md:hidden" />
      <section
        aria-label="Selected torrents"
        className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 panel rounded-3xl p-1.5 shadow-2xl duration-200 ease-out animate-in fade-in-0 slide-in-from-bottom-4 md:sticky md:inset-x-auto md:bottom-5 md:mx-auto md:mt-4 md:flex md:w-fit md:items-center md:rounded-full"
      >
        <div className="flex items-center md:border-r md:pr-1.5">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Clear selection"
            onClick={onClear}
          >
            <X />
          </Button>
          <span
            aria-live="polite"
            className="px-1 font-medium whitespace-nowrap tabular-nums"
          >
            {torrents.length} selected
          </span>
          {torrents.length < total && (
            <Button
              variant="ghost"
              className="ml-auto px-3 text-muted-foreground md:ml-0"
              onClick={onSelectAll}
            >
              Select all {total}
            </Button>
          )}
        </div>
        <div className="flex md:pl-1.5">
          {action(
            "Resume",
            <Play />,
            () => run("resume", stopped),
            stopped.length > 0,
          )}
          {action(
            "Pause",
            <Pause />,
            () => run("pause", running),
            running.length > 0,
          )}
          {action(
            "Announce",
            <Radio />,
            () => setDialog("announce"),
            torrents.some(isActive),
          )}
          {action("Preset", <Tag />, () => setDialog("preset"))}
          {action("Client", <Fingerprint />, () => setDialog("client"))}
          {action(
            "Delete",
            <Trash2 />,
            () => setDialog("delete"),
            true,
            "text-destructive hover:text-destructive",
          )}
        </div>
      </section>
      {dialog}
    </>
  );
}
