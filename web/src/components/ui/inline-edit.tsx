import { Pencil } from "lucide-react";
import { useEffect, useId, useRef } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface InlineEditProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Start with the text selected (e.g. for a freshly-created draft). */
  startInEditMode?: boolean;
  /** Sets the text style. Give the size for `md:` too, since `Input` has its own. */
  className?: string;
  ariaLabel?: string;
  invalid?: boolean;
}

/**
 * Text that is edited in place. It is always an input that looks like text, so nothing moves
 * when editing starts. Enter finishes, Escape restores the text from before.
 */
export function InlineEdit({
  value,
  onChange,
  placeholder,
  disabled,
  startInEditMode = false,
  className,
  ariaLabel = "Edit",
  invalid,
}: InlineEditProps) {
  const ref = useRef<HTMLInputElement>(null);
  const before = useRef(value);
  const id = useId();

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on mount
  useEffect(() => {
    if (!startInEditMode) return;
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return (
    <label
      htmlFor={id}
      className="group inline-flex h-9 max-w-full cursor-text items-center gap-2 rounded-lg px-2 transition-colors duration-200 focus-within:bg-accent hover:bg-accent has-disabled:cursor-not-allowed"
    >
      <Input
        ref={ref}
        id={id}
        type="text"
        value={value}
        // For browsers without `field-sizing`.
        size={Math.max(value.length, placeholder?.length ?? 0, 1)}
        onFocus={() => {
          before.current = value;
        }}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            if (e.key === "Escape") onChange(before.current);
            e.currentTarget.blur();
          }
        }}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        className={cn(
          "h-full w-auto max-w-full rounded-none border-0 bg-transparent p-0 text-ellipsis outline-none [field-sizing:content]",
          className,
        )}
      />
      <Pencil
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground transition-opacity duration-200 group-focus-within:opacity-0 group-has-disabled:opacity-0"
      />
    </label>
  );
}
