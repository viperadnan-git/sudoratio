import type * as React from "react";

import { cn } from "@/lib/utils";

function Input({
  className,
  type,
  onWheel,
  ...props
}: React.ComponentProps<"input">) {
  // For number inputs: blur on wheel to prevent accidental value changes when
  // scrolling the page. Caller-provided onWheel still runs.
  const handleWheel = (e: React.WheelEvent<HTMLInputElement>) => {
    onWheel?.(e);
    if (type === "number" && !e.defaultPrevented) {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      type={type}
      data-slot="input"
      onWheel={handleWheel}
      className={cn(
        "h-10 w-full min-w-0 rounded-lg border border-border bg-muted px-3 text-base text-foreground tabular-nums transition-colors placeholder:text-muted-foreground disabled:cursor-not-allowed [&::-webkit-search-cancel-button]:cursor-pointer disabled:opacity-50 aria-invalid:border-destructive md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
