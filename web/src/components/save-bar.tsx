import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Takes the place of the phone tab bar, or floats above the page, while a form has unsaved edits. Saving submits the form. */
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
        "z-20 mx-auto mt-4 flex max-w-xl items-center gap-2 panel rounded-full p-1.5 pl-5 shadow-2xl transition-[opacity,translate] duration-200 ease-out max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:z-40 max-md:min-h-17 max-md:pr-3 md:sticky md:bottom-5 md:w-full",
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
