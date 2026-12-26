import * as React from "react";
import { Drawer as DrawerPrimitive } from "vaul";
import { isOnToast } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";

/** The drawer around, with `close` unless it can't be dismissed. */
const InsideDrawer = React.createContext<{
  close?: () => void;
  content: React.RefObject<HTMLDivElement | null>;
} | null>(null);

/** Keeps its speed to the end, so the last of a sheet doesn't creep off the screen. */
const EXIT = { duration: 220, easing: "cubic-bezier(0.3, 0.5, 0.7, 0.9)" };
/** The same for vaul's own animations, whose styles are outside every cascade layer. */
const TIMING =
  "[animation-duration:350ms]! data-[state=closed]:[animation-duration:220ms]! data-[state=closed]:[animation-timing-function:cubic-bezier(0.3,0.5,0.7,0.9)]!";

function Drawer({
  onOpenChange,
  dismissible = true,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  // A nested drawer must leave the page's scroll lock to the one under it.
  const nested = React.useContext(InsideDrawer) !== null;
  const content = React.useRef<HTMLDivElement>(null);
  const leaving = React.useRef(false);

  // Closing renders the page again, which can hold up an animation that starts with it. So a
  // bottom sheet slides out first, and closes once it is off the screen.
  const close = async () => {
    const sheet = content.current;
    if (leaving.current) return;
    if (sheet?.dataset.vaulDrawerDirection === "bottom") {
      leaving.current = true;
      // The portal puts both straight into the body, the overlay first.
      const overlay = sheet.previousElementSibling as HTMLElement | null;
      const options = {
        ...EXIT,
        duration: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : EXIT.duration,
        fill: "forwards",
      } as const;
      // From where it is now to just below the screen; a partly open sheet is already moved down.
      const shift = Number.parseFloat(
        getComputedStyle(sheet).translate.split(" ")[1] ?? "0",
      );
      const y = shift + window.innerHeight - sheet.getBoundingClientRect().top;
      overlay?.animate({ opacity: 0 }, options);
      // Rejects when the sheet is removed meanwhile.
      await sheet
        .animate({ translate: `0 ${y}px` }, options)
        .finished.catch(() => {});
      leaving.current = false;
      for (const el of [sheet, overlay]) {
        if (el) el.style.animation = "none";
      }
    }
    onOpenChange?.(false);
  };

  return (
    <InsideDrawer value={{ close: dismissible ? close : undefined, content }}>
      <DrawerPrimitive.Root
        data-slot="drawer"
        nested={nested}
        onOpenChange={(open) => (open ? onOpenChange?.(true) : close())}
        dismissible={dismissible}
        // Vaul drops a drag that began as a scroll or sideways; `useSheetDrag` does it all.
        handleOnly
        {...props}
      />
    </InsideDrawer>
  );
}

function DrawerTrigger({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        "fixed inset-0 z-50 bg-black/40 backdrop-blur-md",
        TIMING,
        className,
      )}
      {...props}
    />
  );
}

/** Whether nothing between the touched element and the drawer can scroll up. */
function atTop(target: Element, drawer: Element) {
  for (let el: Element | null = target; el && el !== drawer; ) {
    if (el.scrollTop > 0) return false;
    el = el.parentElement;
  }
  return true;
}

const SETTLE = "0.35s cubic-bezier(0.32, 0.72, 0, 1)";

function settle(drawer: HTMLElement, expand: boolean) {
  delete drawer.dataset.dragged;
  if (expand) delete drawer.dataset.partial;
  drawer.style.transition = `transform ${SETTLE}, translate ${SETTLE}, padding ${SETTLE}, border-radius ${SETTLE}`;
  drawer.style.transform = "translate3d(0, 0, 0)";
}

/**
 * Touch dragging for bottom sheets. A partly open sheet follows the finger both ways; an
 * open one scrolls, and follows the finger down once its content is at the top.
 */
function useSheetDrag() {
  const close = React.useContext(InsideDrawer)?.close;
  const drag = React.useRef<{
    /** Where the finger last was before the sheet could follow it. */
    x: number;
    y: number;
    touchedAt: number;
    /** How far up the sheet can go. */
    room: number;
    start: { y: number; time: number } | null;
    distance: number;
  } | null>(null);

  const end = (e: React.TouchEvent<HTMLDivElement>) => {
    const d = drag.current;
    const drawer = e.currentTarget;
    drag.current = null;
    if (!d?.start) return;
    const speed = d.distance / (e.timeStamp - d.start.time);
    const lifted = e.type === "touchend";
    // A flick that mostly scrolled must not close it.
    const flicked = speed > 0.4 && d.distance > d.y - d.touchedAt;
    if (lifted && (flicked || d.distance > drawer.offsetHeight / 4)) {
      // Still marked as dragged, so its corners stay round on the way out.
      return close?.();
    }
    settle(drawer, lifted && d.distance < -d.room / 8);
  };

  return {
    onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => {
      const drawer = e.currentTarget;
      const target = e.target as Element;
      const allowed =
        close &&
        e.touches.length === 1 &&
        drawer.dataset.vaulDrawerDirection === "bottom" &&
        // React also reports touches in dialogs opened from this drawer.
        drawer.contains(target) &&
        !target.closest("[data-vaul-no-drag], select") &&
        !window.getSelection()?.toString();
      if (!allowed) return end(e);
      const { clientX: x, clientY: y } = e.touches[0];
      const partial = drawer.dataset.partial !== undefined;
      const room = partial
        ? drawer.getBoundingClientRect().bottom - window.innerHeight
        : 0;
      drag.current = { x, y, touchedAt: y, room, start: null, distance: 0 };
    },
    onTouchMove: (e: React.TouchEvent<HTMLDivElement>) => {
      const d = drag.current;
      const drawer = e.currentTarget;
      if (!d) return;
      const { clientX: x, clientY: y } = e.touches[0];
      if (!d.start) {
        const moved = d.room ? Math.abs(y - d.y) : y - d.y;
        if (moved < 0 || !atTop(e.target as Element, drawer)) {
          d.x = x;
          d.y = y;
        } else if (moved > 10 && moved > Math.abs(x - d.x)) {
          d.start = { y, time: e.timeStamp };
          drawer.dataset.dragged = "";
        }
        return;
      }
      d.distance = Math.max(-d.room, y - d.start.y);
      drawer.style.transition = `border-radius ${SETTLE}`;
      drawer.style.transform = `translate3d(0, ${d.distance}px, 0)`;
    },
    onTouchEnd: end,
    onTouchCancel: end,
  };
}

/**
 * Draggable bottom sheet, or a floating side panel with `direction="right"`. A `partial`
 * sheet opens partway and fills the screen when dragged up.
 */
function DrawerContent({
  className,
  children,
  partial,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content> & {
  partial?: boolean;
}) {
  const sheetDrag = useSheetDrag();
  // A wheel or the Tab key can't drag the sheet, but must reach what is below the screen.
  const expand = (e: React.SyntheticEvent<HTMLDivElement>) => {
    const drawer = e.currentTarget;
    if (drawer.dataset.partial !== undefined) settle(drawer, true);
  };
  return (
    <DrawerPortal data-slot="drawer-portal">
      <DrawerOverlay />
      <DrawerPrimitive.Content
        ref={React.useContext(InsideDrawer)?.content}
        data-slot="drawer-content"
        data-partial={partial ? "" : undefined}
        className={cn(
          "group/drawer-content fixed z-50 flex flex-col overflow-hidden panel text-sm text-popover-foreground outline-none",
          TIMING,
          "data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:h-dvh data-[vaul-drawer-direction=bottom]:rounded-t-3xl",
          // The wider exit clears the gap beside the panel. Hashes and URLs stay selectable.
          "data-[vaul-drawer-direction=right]:inset-y-3 data-[vaul-drawer-direction=right]:right-3 data-[vaul-drawer-direction=right]:w-[min(560px,calc(100%-1.5rem))] data-[vaul-drawer-direction=right]:rounded-3xl data-[vaul-drawer-direction=right]:select-text! data-[vaul-drawer-direction=right]:[--initial-transform:calc(100%+0.75rem)]",
          // `translate` adds to the `transform` that vaul animates and dragging sets.
          "data-partial:data-[vaul-drawer-direction=bottom]:translate-y-[42dvh]",
          // Dragged up, it fills the screen: clear the notch, and round the corners only on the move.
          partial &&
            "data-[vaul-drawer-direction=bottom]:not-data-partial:pt-[env(safe-area-inset-top)] data-[vaul-drawer-direction=bottom]:not-data-partial:not-data-dragged:rounded-t-none",
          // What is in a sheet that moves must neither bounce nor scroll.
          "[&_.overflow-y-auto]:overscroll-none data-[vaul-drawer-direction=bottom]:[&[data-partial]_.overflow-y-auto]:overflow-y-hidden [&[data-dragged]_.overflow-y-auto]:overflow-y-hidden",
          className,
        )}
        {...sheetDrag}
        onPointerDownOutside={(e) => isOnToast(e) && e.preventDefault()}
        onWheel={expand}
        onKeyUp={(e) => e.key === "Tab" && expand(e)}
        {...props}
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 hidden h-1 w-10 shrink-0 rounded-full bg-foreground/25 group-data-[vaul-drawer-direction=bottom]/drawer-content:block"
        />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn("flex flex-col gap-1 p-5", className)}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn("text-lg leading-snug font-medium", className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
};
