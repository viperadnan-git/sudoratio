import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { getToken } from "@/lib/auth";

export const Route = createFileRoute("/_authed")({
  // Only checks that a token exists, so the page draws at once. `api` handles a rejected one.
  beforeLoad: ({ location }) => {
    if (typeof window === "undefined") return;
    if (!getToken()) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
