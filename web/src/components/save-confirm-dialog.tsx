// "Review and save" confirmation with a diff list, for engine and preset saves.

import { DiffList, type DiffListItem } from "@/components/diff-list";
import { Button } from "@/components/ui/button";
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

import { useLast } from "@/hooks/use-last";

export function SaveConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  items,
  pending,
  confirmLabel,
  pendingLabel = "Saving…",
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  items: DiffListItem[];
  pending: boolean;
  confirmLabel: string;
  pendingLabel?: string;
  onConfirm: () => void | Promise<void>;
  /** Follows the list of changes. */
  children?: React.ReactNode;
}) {
  const shown = useLast(open ? items : null) ?? [];
  const extra = useLast(open ? (children ?? false) : null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!pending}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {shown.length === 0 ? (
          <Empty className="rounded-2xl bg-muted p-5">
            <EmptyDescription>No changes</EmptyDescription>
          </Empty>
        ) : (
          <DiffList items={shown} />
        )}
        {extra}

        <DialogFooter>
          <DialogCancel
            onClick={() => onOpenChange(false)}
            disabled={pending}
          />
          <Button
            type="button"
            onClick={onConfirm}
            disabled={pending || shown.length === 0}
          >
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
