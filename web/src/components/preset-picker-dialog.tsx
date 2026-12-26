// Pick a preset when adding or moving a torrent.

import { Check } from "lucide-react";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { clientLabel, effectiveClient } from "@/lib/clients";
import { fmtSpeed } from "@/lib/format";
import { usePresets, useProfiles } from "@/lib/queries";
import type { Torrent } from "@/lib/types";

export function PresetPickerDialog({
  open,
  onOpenChange,
  selectedId,
  onSelect,
  title = "Move to preset",
  description,
  moving,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  selectedId?: string | null;
  onSelect: (presetId: string) => void;
  title?: string;
  description?: string;
  /** Torrents that move: shows which presets would change their client. */
  moving?: Torrent[];
}) {
  const { data: presets, isLoading } = usePresets();
  const { data: profiles } = useProfiles();
  const items = presets ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="-mx-2 max-h-[55vh] overflow-y-auto overscroll-contain scroll-fade space-y-1 p-0.5">
          {items.length === 0 && (
            <Empty className="py-6">
              <EmptyDescription>
                {isLoading ? "Loading presets…" : "No other presets"}
              </EmptyDescription>
            </Empty>
          )}
          {items.map((p) => {
            const active = p.id === selectedId;
            const client = effectiveClient(p, profiles);
            const switches = moving?.some(
              (t) => !t.own_client && t.client !== client?.id,
            );
            return (
              <Item
                key={p.id}
                asChild
                variant={active ? "muted" : "default"}
                className="flex-nowrap text-left -outline-offset-2 hover:bg-accent"
              >
                <button
                  type="button"
                  onClick={() => onSelect(p.id)}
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
                      {`${fmtSpeed(p.policy.min_upload_speed * 1000)} – ${fmtSpeed(p.policy.max_upload_speed * 1000)}, ${p.policy.max_active_torrents} ${p.policy.max_active_torrents === 1 ? "slot" : "slots"}`}
                      {client && (
                        <span className="block">
                          {switches && "Switches to "}
                          {clientLabel(client)}
                        </span>
                      )}
                    </ItemDescription>
                  </ItemContent>
                  {active && (
                    <Check className="size-5 shrink-0" aria-hidden="true" />
                  )}
                </button>
              </Item>
            );
          })}
        </div>

        <DialogFooter>
          <DialogCancel onClick={() => onOpenChange(false)} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
