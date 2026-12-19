import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Floats above the page (and the phone tab bar) while a form has unsaved edits. Saving submits the form. */
export function SaveBar({
  open,
  message,
  discardLabel = "Discard",
  saveLabel,
  canSave,
  busy,
  onDiscard,
}: {
  open: boolean;
  message: string;
  discardLabel?: string;
  saveLabel: string;
  canSave: boolean;
  busy: boolean;
  onDiscard: () => void;
}) {
  return (
    <div
      inert={!open}
      className={cn(
        "sticky bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-20 mx-auto mt-4 flex w-full max-w-xl items-center gap-2 panel rounded-full p-1.5 pl-5 shadow-2xl transition-[opacity,translate] duration-200 ease-out md:bottom-5",
        !open && "translate-y-3 opacity-0",
      )}
    >
      <span
        aria-live="polite"
        className="min-w-0 flex-1 truncate text-sm font-medium"
      >
        {open && message}
      </span>
      <Button
        type="button"
        variant="ghost"
        onClick={onDiscard}
        disabled={busy}
        className="px-4"
      >
        {discardLabel}
      </Button>
      <Button type="submit" disabled={!canSave || busy}>
        {saveLabel}
      </Button>
    </div>
  );
}
