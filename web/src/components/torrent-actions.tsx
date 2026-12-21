import {
  Fingerprint,
  ListChecks,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  Tag,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ChangeClientDialog } from "@/components/change-client-dialog";
import { PresetPickerDialog } from "@/components/preset-picker-dialog";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLast } from "@/hooks/use-last";
import { isActive } from "@/lib/format";
import { useReportedAction } from "@/lib/torrent-action";
import type { Torrent } from "@/lib/types";

type ConfirmKind = "announce" | "delete";
type DialogKind = ConfirmKind | "preset" | "client";

/**
 * The dialogs behind the torrent menus. Mounted on first use, so long lists stay cheap.
 * A dialog acts on the torrents it opened with, whatever the live list does meanwhile.
 */
export function useTorrentDialog(torrents: Torrent[]) {
  const [open, setOpen] = useState<{
    kind: DialogKind;
    torrents: Torrent[];
  } | null>(null);
  const shown = useLast(open);
  return {
    setDialog: (kind: DialogKind) => setOpen({ kind, torrents }),
    dialog: shown && (
      <TorrentDialog
        {...shown}
        open={open !== null}
        onClose={() => setOpen(null)}
      />
    ),
  };
}

function TorrentDialog({
  torrents,
  kind,
  open,
  onClose,
}: {
  torrents: Torrent[];
  kind: DialogKind;
  open: boolean;
  onClose: () => void;
}) {
  const { run, isPending } = useReportedAction();

  if (kind === "preset") {
    const presetIds = new Set(torrents.map((t) => t.preset_id));
    const presetId = presetIds.size === 1 ? [...presetIds][0] : null;
    return (
      <PresetPickerDialog
        open={open}
        onOpenChange={(v) => !v && onClose()}
        selectedId={presetId}
        moving={torrents}
        onSelect={async (id) => {
          if (id !== presetId) await run("preset", torrents, { preset_id: id });
          onClose();
        }}
        title="Change preset"
        description={
          torrents.length === 1
            ? torrents[0].name
            : `${torrents.length} torrents`
        }
      />
    );
  }
  if (kind === "client") {
    return (
      <ChangeClientDialog
        torrents={torrents}
        open={open}
        pending={isPending}
        onClose={onClose}
        onConfirm={async (client) => {
          await run("client", torrents, { client });
          onClose();
        }}
      />
    );
  }
  const targets = kind === "announce" ? torrents.filter(isActive) : torrents;
  return (
    <ConfirmDialog
      kind={kind}
      open={open}
      torrents={targets}
      pending={isPending}
      onCancel={onClose}
      onConfirm={async () => {
        await run(
          kind,
          targets,
          kind === "announce" ? { event: "none" } : undefined,
        );
        onClose();
      }}
    />
  );
}

interface MenuProps {
  t: Torrent;
  onDialog: (kind: DialogKind) => void;
  /** Starts selecting several. Left out where there is no list. */
  onSelect?: (id: string) => void;
}

/** Entries shared by the button menu and the right-click menu. */
function MenuItems({
  t,
  onDialog,
  onSelect,
  Item,
  Separator,
}: MenuProps & {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
}) {
  const { run } = useReportedAction();
  return (
    <>
      {t.state === "stopped" ? (
        <Item onSelect={() => run("resume", [t])}>
          <Play />
          Resume
        </Item>
      ) : (
        <Item onSelect={() => run("pause", [t])}>
          <Pause />
          Pause
        </Item>
      )}
      <Item disabled={!isActive(t)} onSelect={() => onDialog("announce")}>
        <Radio />
        Announce now
      </Item>
      <Item onSelect={() => onDialog("preset")}>
        <Tag />
        Change preset
      </Item>
      <Item onSelect={() => onDialog("client")}>
        <Fingerprint />
        Change client
      </Item>
      {onSelect && (
        <Item onSelect={() => onSelect(t.id)}>
          <ListChecks />
          Select
        </Item>
      )}
      <Separator />
      <Item variant="destructive" onSelect={() => onDialog("delete")}>
        <Trash2 />
        Delete
      </Item>
    </>
  );
}

export function TorrentActionsKebab(props: MenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Torrent actions">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <MenuItems
          {...props}
          Item={DropdownMenuItem}
          Separator={DropdownMenuSeparator}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TorrentRowContextMenu({
  children,
  ...props
}: MenuProps & { children: ReactNode }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        <MenuItems
          {...props}
          Item={ContextMenuItem}
          Separator={ContextMenuSeparator}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function TorrentActions({
  t,
  onSelect,
}: Pick<MenuProps, "t" | "onSelect">) {
  const { setDialog, dialog } = useTorrentDialog([t]);
  return (
    <>
      <TorrentActionsKebab t={t} onDialog={setDialog} onSelect={onSelect} />
      {dialog}
    </>
  );
}

function ConfirmDialog({
  kind,
  open,
  torrents,
  pending,
  onCancel,
  onConfirm,
}: {
  kind: ConfirmKind;
  open: boolean;
  torrents: Torrent[];
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const several = torrents.length > 1;
  const meta =
    kind === "delete"
      ? {
          title: several
            ? `Delete ${torrents.length} torrents?`
            : "Delete torrent?",
          description: several
            ? "Sends final stopped announces, then removes the torrents and their announce history. This cannot be undone."
            : "Sends a final stopped announce, then removes the torrent and its announce history. This cannot be undone.",
          confirmLabel: "Delete",
          confirmPending: "Deleting…",
          confirmVariant: "destructive" as const,
        }
      : {
          title: several
            ? `Announce ${torrents.length} torrents now?`
            : "Announce now?",
          description:
            "Contacts trackers outside the normal interval. Some private trackers throttle or warn about frequent manual announces.",
          confirmLabel: "Announce",
          confirmPending: "Announcing…",
          confirmVariant: "default" as const,
        };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && onCancel()}
      dismissible={!pending}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{meta.title}</DialogTitle>
          <DialogDescription>{meta.description}</DialogDescription>
        </DialogHeader>
        <div
          data-vaul-no-drag
          className="max-h-[35vh] space-y-1 overflow-y-auto overscroll-contain rounded-2xl bg-muted px-4 py-3 font-medium break-words"
        >
          {torrents.map((t) => (
            <p key={t.id}>{t.name}</p>
          ))}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={meta.confirmVariant}
            onClick={onConfirm}
            disabled={pending}
          >
            {pending ? meta.confirmPending : meta.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
