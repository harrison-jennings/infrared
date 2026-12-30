import { useCallback, useEffect, useRef, useState } from "react";
import { appConfig } from "./app-config";

export type ApiError = "unauthorized" | "not_found" | "failed";

export type ApiState<T> =
  | { status: "loading"; data: undefined; error: undefined }
  | { status: "ready"; data: T; error: undefined; updatedAt: number }
  /** A failed request. `data` keeps the last successful response, if any, so views stay readable. */
  | { status: "error"; data: T | undefined; error: ApiError; updatedAt: number | undefined };

const LOADING = { status: "loading", data: undefined, error: undefined } as const;

/**
 * The last good answer for each path, kept while the dashboard is open, so a page opened again
 * draws straight away from what it showed last time and refreshes in the background.
 */
const lastAnswers = new Map<string, { data: unknown; updatedAt: number }>();
const MAX_KEPT = 50;

function remember(path: string, data: unknown, updatedAt: number): void {
  lastAnswers.delete(path);
  lastAnswers.set(path, { data, updatedAt });
  if (lastAnswers.size > MAX_KEPT) {
    const oldest = lastAnswers.keys().next().value;
    if (oldest !== undefined) lastAnswers.delete(oldest);
  }
}

function initialState<T>(path: string): ApiState<T> {
  const kept = lastAnswers.get(path);
  if (kept === undefined) return LOADING;
  return { status: "ready", data: kept.data as T, error: undefined, updatedAt: kept.updatedAt };
}

async function request<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await appConfig().fetch(path, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (response.status === 401 || response.status === 403) throw new RequestError("unauthorized");
  if (response.status === 404) throw new RequestError("not_found");
  if (!response.ok) throw new RequestError("failed");
  return (await response.json()) as T;
}

class RequestError extends Error {
  readonly kind: ApiError;

  constructor(kind: ApiError) {
    super(kind);
    this.kind = kind;
  }
}

/**
 * Fetches a JSON API path, optionally polling while the page is visible. Polling pauses in hidden
 * tabs and refreshes as soon as the tab becomes visible again. `pollMs` may depend on the latest
 * data, so a page can poll faster while what it shows is still changing.
 */
export function useApi<T>(
  path: string,
  options: { pollMs?: number | ((data: T | undefined) => number | undefined) } = {},
): ApiState<T> & { reload: () => void } {
  // State is stored with the path it belongs to, so a new path reads as loading immediately, or as
  // its last good answer if this tab has fetched it before.
  const [entry, setEntry] = useState<{ path: string; state: ApiState<T> }>(() => ({
    path,
    state: initialState<T>(path),
  }));
  const [generation, setGeneration] = useState(0);
  const lastGood = useRef<{ path: string; data: T; updatedAt: number } | undefined>(undefined);

  const reload = useCallback(() => {
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request<T>(path, controller.signal)
      .then((data) => {
        const updatedAt = Date.now();
        lastGood.current = { path, data, updatedAt };
        remember(path, data, updatedAt);
        setEntry({ path, state: { status: "ready", data, error: undefined, updatedAt } });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kept = lastAnswers.get(path) as { data: T; updatedAt: number } | undefined;
        const previous = lastGood.current?.path === path ? lastGood.current : kept;
        setEntry({
          path,
          state: {
            status: "error",
            data: previous?.data,
            error: error instanceof RequestError ? error.kind : "failed",
            updatedAt: previous?.updatedAt,
          },
        });
      });
    return () => {
      controller.abort();
    };
  }, [path, generation]);

  const state = entry.path === path ? entry.state : initialState<T>(path);
  const pollMs = typeof options.pollMs === "function" ? options.pollMs(state.data) : options.pollMs;

  useEffect(() => {
    if (pollMs === undefined) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollMs, reload]);

  return { ...state, reload };
}

/** A clock that ticks every `intervalMs`, for keeping relative times current. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

export type PostResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ApiError | "rate_limited"; retryAfterSeconds: number | undefined };

/** Sends a POST to an API path. The browser adds the Origin header the API requires. */
export async function postJson<T>(path: string, body?: unknown): Promise<PostResult<T>> {
  let response: Response;
  try {
    response = await appConfig().fetch(path, {
      method: "POST",
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "failed", retryAfterSeconds: undefined };
  }
  if (response.ok) return { ok: true, data: (await response.json()) as T };
  if (response.status === 429) {
    const body = (await response.json().catch(() => ({}))) as { retryAfterSeconds?: number };
    return { ok: false, error: "rate_limited", retryAfterSeconds: body.retryAfterSeconds };
  }
  const error: ApiError =
    response.status === 401 || response.status === 403
      ? "unauthorized"
      : response.status === 404
        ? "not_found"
        : "failed";
  return { ok: false, error, retryAfterSeconds: undefined };
}

export type SendResult<T> =
  { ok: true; data: T | null } | { ok: false; error: ApiError | "invalid" | "conflict" };

/**
 * Sends a change to an API path: POST, PUT or DELETE, with an optional JSON body. The browser adds
 * the Origin header the API requires. An empty reply (204) comes back as `data: null`.
 */
export async function sendJson<T>(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<SendResult<T>> {
  let response: Response;
  try {
    response = await appConfig().fetch(path, {
      method,
      headers:
        body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "failed" };
  }
  if (response.status === 204) return { ok: true, data: null };
  if (response.ok) return { ok: true, data: (await response.json()) as T };
  const error =
    response.status === 400
      ? "invalid"
      : response.status === 409
        ? "conflict"
        : response.status === 401 || response.status === 403
          ? "unauthorized"
          : response.status === 404
            ? "not_found"
            : "failed";
  return { ok: false, error };
}
