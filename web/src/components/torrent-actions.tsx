import {
  MoreHorizontal,
  MoveRight,
  Pause,
  Play,
  Radio,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";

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
import {
  useAnnounceTorrent,
  useAssignTorrentPreset,
  useDeleteTorrent,
  usePauseTorrent,
  useResumeTorrent,
} from "@/lib/queries";
import type { Torrent } from "@/lib/types";

type ConfirmKind = "announce" | "delete";
type DialogKind = ConfirmKind | "preset";

async function report(request: Promise<unknown>, done: string) {
  try {
    await request;
    toast.success(done);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Request failed");
  }
}

/** The dialogs behind a torrent's menus. Mounted on first use, so long lists stay cheap. */
export function useTorrentDialog(t: Torrent) {
  const [open, setDialog] = useState<DialogKind | null>(null);
  const kind = useLast(open);
  return {
    setDialog,
    dialog: kind && (
      <TorrentDialog
        t={t}
        kind={kind}
        open={open !== null}
        onClose={() => setDialog(null)}
      />
    ),
  };
}

function TorrentDialog({
  t,
  kind,
  open,
  onClose,
}: {
  t: Torrent;
  kind: DialogKind;
  open: boolean;
  onClose: () => void;
}) {
  const del = useDeleteTorrent();
  const announce = useAnnounceTorrent();
  const assign = useAssignTorrentPreset();
  const infoHash = t.info_hash;
  if (!infoHash) return null;

  if (kind === "preset") {
    return (
      <PresetPickerDialog
        open={open}
        onOpenChange={(v) => !v && onClose()}
        selectedId={t.preset_id}
        enforceClientMatch
        onSelect={async (presetId) => {
          if (presetId !== t.preset_id) {
            await report(
              assign.mutateAsync({ infoHash, presetId }),
              "Preset changed",
            );
          }
          onClose();
        }}
        title="Change preset"
        description={t.name}
      />
    );
  }
  return (
    <ConfirmDialog
      kind={kind}
      open={open}
      torrentName={t.name}
      pending={del.isPending || announce.isPending}
      onCancel={onClose}
      onConfirm={async () => {
        await (kind === "delete"
          ? report(del.mutateAsync(infoHash), "Deleted")
          : report(
              announce.mutateAsync({ infoHash, event: "none" }),
              "Announce sent",
            ));
        onClose();
      }}
    />
  );
}

interface MenuProps {
  t: Torrent;
  onDialog: (kind: DialogKind) => void;
}

/** Entries shared by the button menu and the right-click menu. */
function MenuItems({
  t,
  onDialog,
  Item,
  Separator,
}: MenuProps & {
  Item: typeof DropdownMenuItem | typeof ContextMenuItem;
  Separator: typeof DropdownMenuSeparator | typeof ContextMenuSeparator;
}) {
  const pause = usePauseTorrent();
  const resume = useResumeTorrent();
  const infoHash = t.info_hash;
  if (!infoHash) return null;
  return (
    <>
      {t.state === "stopped" ? (
        <Item onSelect={() => report(resume.mutateAsync(infoHash), "Resumed")}>
          <Play />
          Resume
        </Item>
      ) : (
        <Item onSelect={() => report(pause.mutateAsync(infoHash), "Paused")}>
          <Pause />
          Pause
        </Item>
      )}
      <Item
        disabled={t.state !== "downloading" && t.state !== "seeding"}
        onSelect={() => onDialog("announce")}
      >
        <Radio />
        Announce now
      </Item>
      <Item onSelect={() => onDialog("preset")}>
        <MoveRight />
        Change preset
      </Item>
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
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Torrent actions"
          onClick={(e) => e.stopPropagation()}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-52"
        onClick={(e) => e.stopPropagation()}
      >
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

export function TorrentActions({ t }: { t: Torrent }) {
  const { setDialog, dialog } = useTorrentDialog(t);
  return (
    <>
      <TorrentActionsKebab t={t} onDialog={setDialog} />
      {dialog}
    </>
  );
}

function ConfirmDialog({
  kind,
  open,
  torrentName,
  pending,
  onCancel,
  onConfirm,
}: {
  kind: ConfirmKind;
  open: boolean;
  torrentName: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const meta =
    kind === "delete"
      ? {
          title: "Delete torrent?",
          description:
            "Sends a final stopped announce, then removes the torrent and its announce history. This cannot be undone.",
          confirmLabel: "Delete",
          confirmPending: "Deleting…",
          confirmVariant: "destructive" as const,
        }
      : {
          title: "Announce now?",
          description:
            "Contacts the tracker outside the normal interval. Some private trackers throttle or warn about frequent manual announces.",
          confirmLabel: "Announce",
          confirmPending: "Announcing…",
          confirmVariant: "default" as const,
        };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !pending && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{meta.title}</DialogTitle>
          <DialogDescription>{meta.description}</DialogDescription>
        </DialogHeader>
        <p className="rounded-2xl bg-muted px-4 py-3 font-medium break-words">
          {torrentName}
        </p>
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
