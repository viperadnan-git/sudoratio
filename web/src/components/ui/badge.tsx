import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        secondary: "bg-foreground/8 [&>svg]:text-muted-foreground",
        success: "bg-success/18 dark:bg-success/28 [&>svg]:text-success",
        signal: "bg-signal/20 [&>svg]:text-signal",
        warn: "bg-warn/18 dark:bg-warn/28 [&>svg]:text-warn",
        destructive:
          "bg-destructive/18 dark:bg-destructive/36 [&>svg]:text-destructive",
        outline: "raised",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
