// Fetch wrapper that injects Authorization: Bearer <hex> on every request.
// On 401, clears the token (and opens /login, which returns here after sign-in).

import { apiUrlChanged, getApiUrl } from "@/lib/api-url";
import { clearToken, getToken } from "@/lib/auth";

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const STATUS_MESSAGES: Record<number, string> = {
  403: "The server refused the request",
  404: "The server does not have this",
  413: "This is too large for the server, or a proxy in front of it",
  429: "Too many requests. Try again in a moment",
  500: "The server had an internal error",
  502: "The server is not responding",
  503: "The server is unavailable. Try again in a moment",
  504: "The server took too long to respond",
};

/** Falls back to plain text (axum's own rejections), then the status. Proxies answer in HTML. */
export function responseMessage(
  status: number,
  contentType: string | null,
  body: unknown,
): string {
  const message = (body as { message?: unknown } | null)?.message;
  if (typeof message === "string" && message) return message;
  if (typeof body === "string" && contentType?.startsWith("text/plain")) {
    const text = body.trim();
    if (text) return text;
  }
  const known = STATUS_MESSAGES[status] ?? "The server rejected the request";
  return `${known} (HTTP ${status})`;
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** When true, send the body as `application/octet-stream` (raw bytes). */
  rawBody?: boolean;
  /** When true, a 401 throws without clearing the stored token or redirecting. */
  skipAuthReset?: boolean;
}

export async function api<T = unknown>(
  path: string,
  opts: ApiOptions = {},
): Promise<T> {
  if (apiUrlChanged()) {
    throw new Error("The API URL changed in another tab. Reload this page");
  }
  const token = getToken();
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(opts.headers ?? {}),
  };
  if (token) headers.authorization = `Bearer ${token}`;

  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    if (opts.rawBody) {
      body = opts.body as BodyInit;
    } else {
      headers["content-type"] = headers["content-type"] ?? "application/json";
      body =
        typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
  }

  const res = await fetch(getApiUrl() + path, {
    method: opts.method ?? "GET",
    headers,
    body,
    signal: opts.signal,
  }).catch((e: unknown) => {
    // Browsers only say "Failed to fetch". Aborts are not TypeErrors.
    if (e instanceof TypeError) {
      throw new Error("Could not reach the server", { cause: e });
    }
    throw e;
  });

  if (res.status === 401) {
    const { pathname, search } = window.location;
    // A request that outlives signing out must not reload the login page.
    if (!opts.skipAuthReset && pathname !== "/login") {
      clearToken();
      window.location.replace(
        `/login?redirect=${encodeURIComponent(pathname + search)}`,
      );
    }
    throw new ApiError(401, "Sign in again", "unauthorized");
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      responseMessage(res.status, res.headers.get("content-type"), parsed),
      (parsed as { code?: string } | null)?.code,
    );
  }
  return parsed as T;
}

export const errorMessage = (e: unknown, fallback: string) =>
  e instanceof Error ? e.message : fallback;
