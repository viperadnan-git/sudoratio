import { Link, useLocation } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Files,
  Fingerprint,
  Pin,
  Plus,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";

import { AddTorrentDialog } from "@/components/add-torrent-dialog";
import { Logo } from "@/components/logo";
import { SessionMenu } from "@/components/session-menu";
import { Button } from "@/components/ui/button";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@/components/ui/navigation-menu";
import { clientName, effectiveClient, pinnedClient } from "@/lib/clients";
import { fmtSpeed } from "@/lib/format";
import { usePresetSelection } from "@/lib/preset-context";
import { usePresets, useProfiles, useStats } from "@/lib/queries";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/", label: "Torrents", Icon: Files },
  { to: "/clients", label: "Clients", Icon: Fingerprint },
  { to: "/config", label: "Settings", Icon: SlidersHorizontal },
] as const;

export function AppShell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 bg-background/50 pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 md:h-20 md:gap-6 md:px-6 lg:px-8">
          <Link to="/" className="w-fit shrink-0 rounded-full">
            <Logo />
          </Link>

          <NavigationMenu
            viewport={false}
            aria-label="Main"
            className="panel hidden flex-none rounded-full p-1 md:flex"
          >
            <NavigationMenuList className="tab-slide relative gap-1">
              {NAV.map(({ to, label, Icon }) => (
                <NavigationMenuItem key={to}>
                  <NavigationMenuLink asChild className="h-10">
                    <Link
                      to={to}
                      activeOptions={{
                        exact: to === "/",
                        includeSearch: false,
                      }}
                    >
                      <Icon aria-hidden="true" />
                      {label}
                    </Link>
                  </NavigationMenuLink>
                </NavigationMenuItem>
              ))}
            </NavigationMenuList>
          </NavigationMenu>

          <div className="ml-auto flex min-w-0 items-center gap-2">
            {/* The torrents page already shows both speeds, so the client takes their place there. */}
            {pathname !== "/" && <HeaderSpeeds />}
            <ClientChip
              className={cn("md:hidden", pathname === "/" && "xl:inline-flex")}
            />
            <div className="hidden md:block">
              <AddTorrentDialog>
                <Button>
                  <Plus />
                  Add torrent
                </Button>
              </AddTorrentDialog>
            </div>
            <SessionMenu />
          </div>
        </div>
        <OfflineNotice />
      </header>

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1440px] px-4 pt-2 pb-[calc(7rem+env(safe-area-inset-bottom))] md:px-6 md:pb-12 lg:px-8"
      >
        {children}
      </main>

      {/* Phone tab bar: thumb-reach navigation plus the primary action. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-center justify-center gap-2 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:hidden">
        <NavigationMenu
          viewport={false}
          aria-label="Main"
          className="panel pointer-events-auto max-w-none min-w-0 rounded-full p-1.5 shadow-2xl [&>div]:w-full"
        >
          <NavigationMenuList className="tab-slide relative gap-1">
            {NAV.map(({ to, label, Icon }) => (
              <NavigationMenuItem key={to} className="flex-1">
                <NavigationMenuLink
                  asChild
                  className="h-13 flex-col justify-center gap-0.5 px-2 py-0 text-xs font-semibold [&_svg]:size-5"
                >
                  <Link
                    to={to}
                    activeOptions={{ exact: to === "/", includeSearch: false }}
                  >
                    <Icon aria-hidden="true" />
                    {label}
                  </Link>
                </NavigationMenuLink>
              </NavigationMenuItem>
            ))}
          </NavigationMenuList>
        </NavigationMenu>
        <AddTorrentDialog>
          <Button
            size="icon"
            aria-label="Add torrent"
            className="pointer-events-auto size-16 shadow-2xl"
          >
            <Plus className="size-6" />
          </Button>
        </AddTorrentDialog>
      </div>
    </div>
  );
}

/** Live numbers stop moving without a word when the server goes away. */
function OfflineNotice() {
  const { dataUpdatedAt, errorUpdatedAt } = usePresets();
  if (errorUpdatedAt <= dataUpdatedAt) return null;
  return (
    <p
      role="alert"
      className="flex items-center justify-center gap-2 px-4 pb-3 text-sm text-pretty"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-destructive"
      />
      The server is not responding. Numbers may be out of date.
    </p>
  );
}

/** Its own component, so polling stats re-renders only this. */
function HeaderSpeeds() {
  const { data } = useStats();
  return (
    <div className="mr-2 hidden items-center gap-4 text-sm whitespace-nowrap tabular-nums xl:flex">
      <span className="inline-flex items-center gap-1.5">
        <ArrowUp className="size-4 text-success" aria-label="Upload" />
        {fmtSpeed(data?.upload_speed)}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <ArrowDown className="size-4 text-signal" aria-label="Download" />
        {fmtSpeed(data?.download_speed)}
      </span>
    </div>
  );
}

/**
 * The client announces go out as. Follows the preset in view: one with its own client
 * gets a pin and its colour and opens its settings; otherwise the plain active client.
 */
function ClientChip({ className }: { className?: string }) {
  const { pathname, search } = useLocation();
  const { activeId } = usePresetSelection();
  const { data: presets } = usePresets();
  const { data: profiles } = useProfiles();

  const presetId =
    pathname === "/"
      ? activeId
      : pathname === "/config"
        ? (search as { preset?: string }).preset
        : undefined;
  const preset = presets?.find((p) => p.id === presetId);
  const pinned = pinnedClient(preset, profiles);
  const client = effectiveClient(preset, profiles);
  if (!client) return null;

  const chip = cn(
    "inline-flex h-10 min-w-0 items-center gap-2 rounded-full px-3 text-sm md:px-4",
    className,
  );
  const name = (
    <span className="truncate">
      {clientName(client.client)}{" "}
      <span className="text-muted-foreground tabular-nums">
        {client.version}
      </span>
    </span>
  );

  if (preset && pinned) {
    return (
      <Link
        to="/config"
        search={{ preset: preset.id }}
        title={`${preset.name} always announces as this client`}
        className={cn(chip, "border")}
        style={{
          borderColor: preset.color,
          background: `color-mix(in oklch, ${preset.color} 16%, transparent)`,
        }}
      >
        <Pin
          aria-hidden="true"
          className="size-4 shrink-0"
          style={{ color: preset.color }}
        />
        <span className="max-w-[16ch] shrink-0 truncate text-muted-foreground max-[1400px]:sr-only">
          {preset.name} client
        </span>
        {name}
      </Link>
    );
  }
  return (
    <Link
      to="/clients"
      title="Used by every preset that does not choose its own client"
      className={cn(chip, "raised")}
    >
      <Fingerprint
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="shrink-0 text-muted-foreground max-[1400px]:sr-only">
        Active client
      </span>
      {name}
    </Link>
  );
}
