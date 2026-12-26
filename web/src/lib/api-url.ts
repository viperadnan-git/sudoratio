// Developer setting: the server this browser's UI talks to, when it isn't the one serving it.

import { clearToken } from "@/lib/auth";

const STORAGE_KEY = "sudoratio.api_url";

/** The origin and optional path prefix of a server, or null when it isn't a usable URL. */
export function parseApiUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.origin + url.pathname.replace(/(\/api\/v1)?\/*$/, "");
}

function stored(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

const loaded = stored();

/** The server this page was loaded for. Empty when it is the one that serves the UI. */
export const getApiUrl = () => loaded;

/** Another tab switched servers: this page's data and the shared token no longer match. */
export const apiUrlChanged = () => stored() !== loaded;

/** Throws unless a sudoratio server answers there. Sends no token. */
export async function checkApiUrl(url: string): Promise<void> {
  const health = await fetch(`${url}/api/v1/health`, {
    signal: AbortSignal.timeout(8000),
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  if (typeof health?.version !== "string") {
    throw new Error("No sudoratio server answered at this URL");
  }
}

/** Signs out and reloads. Empty goes back to the server that serves the UI. */
export function switchApiUrl(url: string): void {
  // The token is the password, so drop it before anything can send it to the new server.
  clearToken();
  if (url && url !== window.location.origin) {
    localStorage.setItem(STORAGE_KEY, url);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
  window.location.replace("/login");
}
