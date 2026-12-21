import { useState } from "react";

import { ClientSelect } from "@/components/client-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { clientLabel, effectiveClient } from "@/lib/clients";
import { isActive } from "@/lib/format";
import { usePresets, useProfiles } from "@/lib/queries";
import type { Torrent } from "@/lib/types";

/** The one value all items share, or undefined. */
function shared<T>(values: T[]): T | undefined {
  return values.every((v) => v === values[0]) ? values[0] : undefined;
}

export function ChangeClientDialog({
  torrents,
  open,
  pending,
  onClose,
  onConfirm,
}: {
  torrents: Torrent[];
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onConfirm: (client: string | null) => void;
}) {
  const { data: profiles } = useProfiles();
  const { data: presets } = usePresets();
  const [picked, setPicked] = useState<string | null>();
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPicked(undefined);
  }

  const current = shared(torrents.map((t) => t.own_client ?? null));
  const value = picked === undefined ? current : picked;

  const presetClient = (t: Torrent) =>
    effectiveClient(
      presets?.find((p) => p.id === t.preset_id),
      profiles,
    );
  const fromPreset = shared(torrents.map(presetClient));
  const chosen = profiles?.find((p) => p.id === value);
  const restarts = torrents.filter(
    (t) => isActive(t) && t.client !== (chosen ?? presetClient(t))?.id,
  ).length;
  const changed = value !== undefined && value !== current;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onClose()}
      dismissible={!pending}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change client</DialogTitle>
          <DialogDescription className="break-words">
            {torrents.length === 1
              ? torrents[0].name
              : `${torrents.length} torrents`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <ClientSelect
            value={value}
            onChange={setPicked}
            emptyLabel={
              fromPreset
                ? `Same as preset (${clientLabel(fromPreset)})`
                : "Same as preset"
            }
          />
          <p
            className="min-h-10 text-xs text-muted-foreground"
            aria-live="polite"
          >
            {value === null
              ? "Follows the preset, also when its client changes."
              : value && "Stays on this client whatever the preset uses."}{" "}
            {changed &&
              restarts > 0 &&
              (torrents.length === 1
                ? "The torrent stops and starts again as the new client. Your totals stay."
                : `${restarts} active ${restarts === 1 ? "torrent stops and starts" : "torrents stop and start"} again as the new client. Your totals stay.`)}
          </p>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => value !== undefined && onConfirm(value)}
            disabled={pending || !changed}
          >
            {pending ? "Changing…" : "Change client"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
