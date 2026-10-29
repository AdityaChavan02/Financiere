/**
 * The one place the browser talks to the server.
 *  - always sends the CSRF header the API requires on writes
 *  - turns error responses into ApiError with the server's message and per-field details
 *  - on 401 anywhere (except the login screens) tells the app to show the sign-in page
 */
import { setSessionHint } from "./session-hint";
import { walkEvent } from "./walkthrough-store";
import { eventFor } from "./walkthroughs";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
export function onUnauthorized(fn: Listener): () => void {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const url = new URL(path, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") headers["X-Financer-CSRF"] = "1";
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: "same-origin",
      signal: opts.signal,
    });
  } catch {
    throw new ApiError(0, "network", "Cannot reach the server. Check your connection and try again.");
  }

  // remember whether someone is signed in, for the early loader (see session-hint.ts)
  if (res.ok && /^\/api\/auth\/(me|login|register|accept-invitation)$/.test(url.pathname)) setSessionHint(true);
  if (res.ok && url.pathname === "/api/auth/logout") setSessionHint(false);
  if (res.status === 401 && url.pathname.startsWith("/api/")) setSessionHint(false);
  if (res.ok && method !== "GET") {
    // a guide step ticks only for a change the server really made
    const event = eventFor(method, url.pathname, opts.body);
    if (event) walkEvent(event);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const e = (
      data as
        | { error?: { code?: string; message?: string; details?: { path: string; message: string }[] } }
        | undefined
    )?.error;
    if (res.status === 401 && !path.startsWith("/api/auth/")) for (const l of unauthorizedListeners) l();
    throw new ApiError(
      res.status,
      e?.code ?? "error",
      e?.message ?? `Request failed (${res.status})`,
      e?.details ?? [],
    );
  }
  return data as T;
}

/** Upload one file (multipart) to an endpoint that expects field "file". */
export async function upload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(path, {
    method: "POST",
    body: form,
    headers: { "X-Financer-CSRF": "1" },
    credentials: "same-origin",
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new ApiError(res.status, e?.code ?? "error", e?.message ?? "Upload failed");
  }
  const event = eventFor("POST", path);
  if (event) walkEvent(event);
  return data as T;
}

/** Fetch a file the server generates (CSV/XLSX/JSON) and save it, keeping the cookie session. */
export async function download(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, "download_failed", "The download failed");
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

/** Download a file produced by a POST (the body carries something that must not sit in a URL). */
export async function downloadPost(
  path: string,
  body: unknown,
  fallbackName: string,
): Promise<{ skipped: string[] }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "X-Financer-CSRF": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
  });
  if (!res.ok) {
    let message = "The download failed";
    try {
      const data = (await res.json()) as { error?: { message?: string } };
      message = data.error?.message ?? message;
    } catch {
      /* keep the generic message */
    }
    throw new ApiError(res.status, "download_failed", message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
  // a backup says here what it could not include
  const skipped = res.headers.get("x-backup-skipped");
  return { skipped: skipped ? (JSON.parse(decodeURIComponent(skipped)) as string[]) : [] };
}

/** Several files in one request (statement intake). The server reads each on its own. */
export async function uploadMany<T>(path: string, files: File[]): Promise<T> {
  const form = new FormData();
  for (const f of files) form.append("file", f, f.name);
  const res = await fetch(path, { method: "POST", body: form, headers: { "X-Financer-CSRF": "1" }, credentials: "same-origin" });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string } } | undefined)?.error;
    throw new ApiError(res.status, e?.code ?? "error", e?.message ?? "Upload failed");
  }
  const event = eventFor("POST", path);
  if (event) walkEvent(event);
  return data as T;
}
