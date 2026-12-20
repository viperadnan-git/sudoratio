import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AppShell } from "@/components/app-shell";
import { ApiError, api } from "@/lib/api";
import { clearToken, getToken } from "@/lib/auth";

let checkedToken: string | null = null;

export const Route = createFileRoute("/_authed")({
  // /health is unauthenticated by design — use a gated endpoint to verify
  // the token. 401 → clear + bounce; other errors fall through.
  beforeLoad: async ({ location }) => {
    if (typeof window === "undefined") return;
    const token = getToken();
    if (!token) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
    // Once per token: this runs on every navigation, and later 401s are handled by `api`.
    if (token === checkedToken) return;
    try {
      await api("/api/v1/config", { skipAuthReset: true });
      checkedToken = token;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearToken();
        throw redirect({ to: "/login", search: { redirect: location.href } });
      }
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
