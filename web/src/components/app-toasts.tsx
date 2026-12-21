// Problems with the whole app.

import { useNavigate, useSearch } from "@tanstack/react-router";
import { HardDrive, RefreshCw } from "lucide-react";

import { StickyToast } from "@/components/sticky-toast";
import { fmtBytes } from "@/lib/format";
import { usePresetSelection } from "@/lib/preset-context";
import {
  usePresets,
  useServerUpdated,
  useStats,
  useSystemUsage,
} from "@/lib/queries";

const HARD_DRIVE = <HardDrive />;
const REFRESH = <RefreshCw />;

/** Each is its own component, so polling re-renders only that one. */
export function AppToasts() {
  const { dataUpdatedAt, errorUpdatedAt } = usePresets();
  // The others would go by old data.
  const online = errorUpdatedAt <= dataUpdatedAt;
  return (
    <>
      <StickyToast
        id="offline"
        open={!online}
        type="error"
        title="The server is not responding"
        description="Numbers may be out of date."
      />
      <TrackersToast online={online} />
      <DiskToast online={online} />
      <UpdateToast online={online} />
    </>
  );
}

function TrackersToast({ online }: { online: boolean }) {
  const navigate = useNavigate();
  const { status } = useSearch({ strict: false });
  const { setActive } = usePresetSelection();
  const { data } = useStats();
  const failing = data?.attention_torrents ?? 0;
  // A few dead trackers are normal. Most of them failing points to the network, proxy or client.
  const most = failing >= 3 && failing > (data?.active_torrents ?? 0) / 2;
  return (
    <StickyToast
      id="trackers"
      open={online && most && status !== "attention"}
      type="warning"
      title="Trackers can’t be reached"
      description="Announces are failing for most active torrents."
      action="View"
      onAction={() => {
        setActive("all");
        navigate({ to: "/", search: { status: "attention" } });
      }}
    />
  );
}

const LOW_DISK_BYTES = 500 * 1024 ** 2;

function DiskToast({ online }: { online: boolean }) {
  const { data } = useSystemUsage(60_000);
  const disk = data?.disk;
  const free = disk ? disk.total - disk.used : 0;
  const low = !!disk && free < LOW_DISK_BYTES;
  return (
    <StickyToast
      id="disk"
      open={online && low}
      type="warning"
      icon={HARD_DRIVE}
      title="Disk almost full"
      description={`${fmtBytes(free)} left.`}
    />
  );
}

function UpdateToast({ online }: { online: boolean }) {
  const { data: updated = false } = useServerUpdated();
  return (
    <StickyToast
      id="update"
      open={online && updated}
      type="info"
      icon={REFRESH}
      title="sudoratio was updated"
      description="Reload to get it."
      action="Reload"
      onAction={() => window.location.reload()}
    />
  );
}
