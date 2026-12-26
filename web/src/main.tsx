// SPA bootstrap. No SSR; the entire app boots in the browser.
//
// `index.html` mounts this module against `<div id="root">`; everything else (page chrome,
// theming, routing) is React-rendered. Production builds output a single `dist/index.html`
// + content-addressed `assets/*` that the Rust backend embeds and serves verbatim.

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorPage, NotFoundPage } from "@/components/error-page";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { apiUrlChanged } from "@/lib/api-url";
import { routeTree } from "./routeTree.gen";
import "./styles.css";

const queryClient = new QueryClient();

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
  // A slow loader holds back only the page body, not the header around it.
  defaultPendingComponent: () => (
    <div className="grid min-h-[50dvh] place-items-center">
      <Spinner className="size-6" />
    </div>
  ),
  defaultErrorComponent: ErrorPage,
  defaultNotFoundComponent: NotFoundPage,
  defaultPendingMs: 100,
  defaultPendingMinMs: 200,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

// Fires only in the other tabs. Until they reload, `api` refuses to send anything.
window.addEventListener("storage", () => {
  if (apiUrlChanged()) window.location.reload();
});

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("missing #root element");

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <RouterProvider router={router} />
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
