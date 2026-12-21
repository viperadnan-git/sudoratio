import { toast } from "sonner";

import { errorMessage } from "@/lib/api";
import { type TorrentAction, useTorrentAction } from "@/lib/queries";
import type { Torrent } from "@/lib/types";

const DONE: Record<TorrentAction, string> = {
  pause: "Paused",
  resume: "Resumed",
  delete: "Deleted",
  announce: "Announce sent",
  preset: "Preset changed",
  client: "Client changed",
};

/** Run an action on torrents and say how it went. One torrent is a list of one. */
export function useReportedAction() {
  const action = useTorrentAction();
  const run = async (
    kind: TorrentAction,
    torrents: Torrent[],
    params?: Record<string, unknown>,
  ) => {
    const infoHashes = torrents.map((t) => t.id);
    const count = infoHashes.length;
    try {
      const { failed } = await action.mutateAsync({ kind, infoHashes, params });
      if (!failed.length)
        toast.success(count > 1 ? `${DONE[kind]}: ${count}` : DONE[kind]);
      else if (count === 1) toast.error(failed[0].message);
      else
        toast.error(`${failed.length} / ${count} failed`, {
          description: [...new Set(failed.map((f) => f.message))].join(". "),
        });
    } catch (e) {
      toast.error(errorMessage(e, "Request failed"));
    }
  };
  return { run, isPending: action.isPending };
}
