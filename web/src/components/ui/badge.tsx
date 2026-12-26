import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "group/badge inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs whitespace-nowrap text-foreground [&>svg]:pointer-events-none [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "font-semibold bg-primary text-primary-foreground",
        secondary:
          "font-semibold bg-foreground/8 [&>svg]:text-muted-foreground",
        success:
          "font-semibold bg-success/18 dark:bg-success/28 [&>svg]:text-success",
        warn: "font-semibold bg-warn/18 dark:bg-warn/28 [&>svg]:text-warn",
        destructive:
          "font-semibold bg-destructive/18 dark:bg-destructive/36 [&>svg]:text-destructive",
        outline: "font-semibold raised",
        // Looks like the text around it.
        ghost: "h-auto px-0 text-inherit",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";
  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
