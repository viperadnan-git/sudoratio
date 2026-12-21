import { type ReactNode, useEffect, useEffectEvent } from "react";
import { toast } from "sonner";

import { useNow } from "@/hooks/use-now";
import { ignoreToast, useIgnored } from "@/lib/ignored-toasts";

/**
 * A toast for something that lasts: it stays while `open`. Closed by the user, it stays away for
 * a day if its id is in `IGNORABLE`, or until `open` turns true again. For something that just
 * happened, call `toast` instead.
 */
export function StickyToast({
  id,
  open,
  type,
  icon,
  title,
  description,
  action,
  onAction,
}: {
  id: string;
  open: boolean;
  type: "error" | "warning" | "info";
  /** Replaces the icon of the type. Keep it constant, or each render redraws the toast. */
  icon?: ReactNode;
  title: string;
  description: string;
  action?: string;
  onAction?: () => void;
}) {
  const ignored = useIgnored(useNow())[id] !== undefined;
  const show = open && !ignored;
  const act = useEffectEvent(() => onAction?.());

  useEffect(() => {
    if (!show) return;
    toast[type](title, {
      id,
      icon,
      description,
      duration: Number.POSITIVE_INFINITY,
      action: action ? { label: action, onClick: () => act() } : undefined,
      onDismiss: (t) => {
        // `toast.dismiss` below gets here too, with `delete` set.
        if (!t.delete) ignoreToast(id);
      },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [show, id, type, icon, title, description, action]);

  return null;
}
