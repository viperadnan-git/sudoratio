import {
  Check,
  Info,
  Loader2,
  OctagonAlert,
  TriangleAlert,
  X,
} from "lucide-react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { useTheme } from "@/components/theme-provider";
import { buttonVariants } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

const BELOW_HEADER = "calc(4.5rem + env(safe-area-inset-top))";

/**
 * Sonner's own styles are outside every cascade layer, so they beat plain utilities: `!` and its
 * `--normal-*` variables override them.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme();
  // Where the tab bar takes the bottom of the screen.
  const phone = !useMediaQuery("(min-width: 48rem)");

  return (
    <Sonner
      theme={theme}
      position={phone ? "top-center" : "bottom-right"}
      swipeDirections={phone ? ["top", "left", "right"] : undefined}
      offset={{ top: BELOW_HEADER }}
      mobileOffset={{ top: BELOW_HEADER }}
      gap={10}
      closeButton
      duration={6000}
      icons={{
        success: <Check />,
        info: <Info />,
        warning: <TriangleAlert />,
        error: <OctagonAlert />,
        loading: <Loader2 className="animate-spin" />,
        close: <X />,
      }}
      style={
        {
          "--width": "25rem",
          "--normal-bg": "transparent",
          "--normal-bg-hover": "var(--accent)",
          "--normal-text": "var(--muted-foreground)",
        } as React.CSSProperties
      }
      toastOptions={{
        unstyled: true,
        closeButtonAriaLabel: "Close",
        classNames: {
          toast: cn(
            "flex w-(--width) items-center gap-3 panel rounded-3xl p-2.5 font-sans text-sm text-popover-foreground shadow-2xl not-has-data-icon:pl-5",
            // An open dialog turns pointer events off for the rest of the page.
            "pointer-events-auto",
            "focus-visible:outline-2! focus-visible:outline-ring!",
            // Only the front one of a closed stack shows its content.
            "data-[expanded=false]:data-[front=false]:*:opacity-0",
          ),
          icon: "grid size-10 shrink-0 place-items-center rounded-full bg-(--tone)/14 text-(--tone) [&_svg]:size-5",
          content: "min-w-0 flex-1 py-1",
          title: "font-semibold text-pretty",
          description: "text-pretty text-muted-foreground!",
          actionButton: buttonVariants({ variant: "secondary", size: "sm" }),
          closeButton: cn(
            buttonVariants({ variant: "ghost", size: "icon-sm" }),
            "order-last -ml-2",
          ),
          success: "[--tone:var(--success)]",
          error: "[--tone:var(--destructive)]",
          warning: "[--tone:var(--warn)]",
          info: "[--tone:var(--signal)]",
          loading: "[--tone:var(--muted-foreground)]",
        },
      }}
      {...props}
    />
  );
};

/** Whether an "outside" click of a dialog landed on a toast, which must not close the dialog. */
const isOnToast = (e: Event) =>
  e.target instanceof Element && !!e.target.closest("[data-sonner-toaster]");

export { isOnToast, Toaster };
