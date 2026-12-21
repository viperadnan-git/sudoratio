// Delete preset confirmation. If torrents reference it, force a reassign target.

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PresetChip } from "@/components/preset-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { useLast } from "@/hooks/use-last";
import { errorMessage } from "@/lib/api";
import { useDeletePreset, usePresets } from "@/lib/queries";
import type { Preset } from "@/lib/types";

export function PresetDeleteDialog({
  open,
  onOpenChange,
  preset: target,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  preset: Preset | null;
}) {
  const last = useLast(target);
  const { data: presets } = usePresets();
  const preset = presets?.find((p) => p.id === last?.id) ?? last;
  const torrentCount = preset?.rollup.torrent_count ?? 0;
  const targets = (presets ?? []).filter((p) => p.id !== preset?.id);
  const [reassignTo, setReassignTo] = useState<string>("default");
  useEffect(() => {
    if (open) setReassignTo("default");
  }, [open]);

  const del = useDeletePreset();
  const busy = del.isPending;
  const needsReassign = torrentCount > 0;

  const onConfirm = async () => {
    if (!preset) return;
    try {
      await del.mutateAsync({
        id: preset.id,
        reassignTo: needsReassign ? reassignTo : undefined,
      });
      toast.success(`Preset “${preset.name}” deleted`);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorMessage(e, "Could not delete the preset"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!busy}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete “{preset?.name}”?</DialogTitle>
          <DialogDescription>
            {needsReassign
              ? `It has ${torrentCount} torrent${torrentCount === 1 ? "" : "s"}. Choose the preset to move ${torrentCount === 1 ? "it" : "them"} to.`
              : "No torrents use this preset."}
          </DialogDescription>
        </DialogHeader>

        {needsReassign && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="lg"
            value={reassignTo}
            onValueChange={(v) => v && setReassignTo(v)}
            aria-label="Move torrents to"
            className="flex-wrap rounded-none"
          >
            {targets.map((p) => (
              <PresetChip
                key={p.id}
                value={p.id}
                active={reassignTo === p.id}
                color={p.color}
                label={p.name}
              />
            ))}
          </ToggleGroup>
        )}

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}>
            {busy ? "Deleting…" : "Delete preset"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
