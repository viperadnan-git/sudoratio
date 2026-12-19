// "Review and save" confirmation with a diff list, for engine and preset saves.

import { DiffList, type DiffListItem } from "@/components/diff-list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { useLast } from "@/hooks/use-last";

export function SaveConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  items,
  pending,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description: string;
  items: DiffListItem[];
  pending: boolean;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
}) {
  const shown = useLast(open && items.length > 0 ? items : null) ?? [];
  return (
    <Dialog open={open} onOpenChange={(v) => !pending && onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {items.length === 0 ? (
          <p className="rounded-2xl bg-muted p-5 text-center text-muted-foreground">
            No changes
          </p>
        ) : (
          <DiffList items={shown} />
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={pending || items.length === 0}
          >
            {pending ? "Saving…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
