// Pick a preset when adding or moving a torrent.

import { Check, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { fmtSpeed } from "@/lib/format";
import { usePresets, useProfiles } from "@/lib/queries";
import type { Preset } from "@/lib/types";

export function PresetPickerDialog({
  open,
  onOpenChange,
  selectedId,
  onSelect,
  title = "Move to preset",
  description,
  /** When true, disable presets whose effective client profile differs from
   * the currently selected one (cross-client moves are rejected by the engine). */
  enforceClientMatch = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  selectedId?: string | null;
  onSelect: (presetId: string) => void;
  title?: string;
  description?: string;
  enforceClientMatch?: boolean;
}) {
  const { data: presets, isLoading } = usePresets();
  const { data: profiles } = useProfiles();
  const items = presets ?? [];

  const activeDefaultId = profiles?.find((p) => p.active)?.id ?? null;
  const resolveProfile = (p: Preset): string | null =>
    profiles?.find((c) => c.id === p.policy.client_profile_id)?.id ??
    activeDefaultId;
  const currentPreset = selectedId
    ? ((presets ?? []).find((p) => p.id === selectedId) ?? null)
    : null;
  const currentProfile = currentPreset ? resolveProfile(currentPreset) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="-mx-2 max-h-[55vh] overflow-y-auto overscroll-contain scroll-fade space-y-1 p-0.5">
          {items.length === 0 && (
            <p className="py-6 text-center text-muted-foreground">
              {isLoading ? "Loading presets…" : "No other presets"}
            </p>
          )}
          {items.map((p) => {
            const active = p.id === selectedId;
            const mismatch =
              enforceClientMatch &&
              currentPreset != null &&
              resolveProfile(p) !== currentProfile;
            return (
              <Item
                key={p.id}
                asChild
                variant={active ? "muted" : "default"}
                className="flex-nowrap text-left -outline-offset-2 enabled:hover:bg-accent disabled:opacity-55"
              >
                <button
                  type="button"
                  onClick={() => onSelect(p.id)}
                  disabled={mismatch}
                  aria-pressed={active}
                >
                  <ItemMedia>
                    <span
                      aria-hidden="true"
                      className="size-9 rounded-xl"
                      style={{ background: p.color }}
                    />
                  </ItemMedia>
                  <ItemContent className="min-w-0 gap-0.5">
                    <ItemTitle>{p.name}</ItemTitle>
                    <ItemDescription>
                      {mismatch
                        ? "Uses a different client. Delete and re-add the torrent to switch."
                        : `${fmtSpeed(p.policy.min_upload_speed * 1000)} to ${fmtSpeed(p.policy.max_upload_speed * 1000)} up, ${p.policy.max_active_torrents} ${p.policy.max_active_torrents === 1 ? "slot" : "slots"}`}
                    </ItemDescription>
                  </ItemContent>
                  {mismatch ? (
                    <Lock
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  ) : active ? (
                    <Check className="size-5 shrink-0" aria-hidden="true" />
                  ) : null}
                </button>
              </Item>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
