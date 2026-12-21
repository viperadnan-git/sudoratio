import { XIcon } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import { isOnToast } from "@/components/ui/sonner";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

const AsDrawer = React.createContext(false);
const Blocked = React.createContext<(() => void) | undefined>(undefined);

/**
 * Centred dialog, or a draggable drawer on phones. The other parts work in both,
 * because vaul builds on the same Radix dialog. `dismissible={false}` holds it open;
 * `onBlockedClose` then hears about attempts to close it.
 */
function Dialog({
  open,
  onOpenChange,
  dismissible = true,
  onBlockedClose,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dismissible?: boolean;
  onBlockedClose?: () => void;
  children: React.ReactNode;
}) {
  const phone = !useMediaQuery("(min-width: 40rem)");
  const [asDrawer, setAsDrawer] = React.useState(phone);
  // Switch only while closed: rotating the phone must not remount a half-filled form.
  if (!open && asDrawer !== phone) setAsDrawer(phone);

  return (
    <AsDrawer value={asDrawer}>
      <Blocked value={dismissible ? undefined : onBlockedClose}>
        {asDrawer ? (
          <Drawer
            autoFocus
            open={open}
            onOpenChange={onOpenChange}
            dismissible={dismissible}
          >
            {children}
          </Drawer>
        ) : (
          <DialogPrimitive.Root
            data-slot="dialog"
            open={open}
            onOpenChange={(v) => (v || dismissible) && onOpenChange(v)}
          >
            {children}
          </DialogPrimitive.Root>
        )}
      </Blocked>
    </AsDrawer>
  );
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/60 duration-300 ease-out data-closed:duration-200 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
}) {
  const onBlocked = React.useContext(Blocked);
  const guards = {
    onEscapeKeyDown: onBlocked,
    onPointerDownOutside: (e: Event) =>
      isOnToast(e) ? e.preventDefault() : onBlocked?.(),
  };
  const body = (
    <div className="relative flex min-h-0 flex-col">
      <div className="grid min-h-0 overflow-y-auto overscroll-contain scroll-fade grid-cols-[minmax(0,1fr)] gap-5 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
        {children}
      </div>
      {showCloseButton && (
        <DialogPrimitive.Close data-slot="dialog-close" asChild>
          <Button
            variant="ghost"
            className="absolute top-3.5 right-3.5 sm:top-4.5 sm:right-4.5"
            size="icon-sm"
            onClick={onBlocked}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );

  if (React.useContext(AsDrawer)) {
    return (
      <DrawerContent
        className={cn(
          "mx-auto max-h-[92svh] data-[vaul-drawer-direction=bottom]:h-auto",
          className,
        )}
        {...guards}
        {...props}
      >
        {body}
      </DrawerContent>
    );
  }
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex max-h-[92svh] w-full max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl panel text-sm text-popover-foreground duration-200 ease-out outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-96 data-closed:animate-out data-closed:duration-150 data-closed:fade-out-0 data-closed:zoom-out-96",
          className,
        )}
        {...guards}
        {...props}
      >
        {body}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pr-10", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 empty:hidden sm:flex-row sm:justify-end",
        className,
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

/** Left out of phone drawers, which close by swipe, a tap outside or their close button. */
function DialogCancel(props: React.ComponentProps<typeof Button>) {
  if (React.useContext(AsDrawer)) return null;
  return (
    <Button type="button" variant="ghost" {...props}>
      {props.children ?? "Cancel"}
    </Button>
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-lg leading-snug font-medium break-words", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-pretty text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogCancel,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
