import { type PublicSnapshot, SNAPSHOT_KEY } from "../../src/shared/status";
import { renderPage } from "./render";

/**
 * The public status page. Its only binding is the KV namespace the monitoring cycle writes the
 * snapshot to; it has no database, no secrets and makes no outbound requests. Static assets
 * (stylesheet, script, fonts, icons) are served before this runs; everything else is the page or a
 * 404. Pages are cached at the edge for a minute, so KV is read at most once a minute per location.
 */

/** HTTPS only, nothing outside the page's own origin, no inline script or style, no framing. */
export const SECURITY_HEADERS: Record<string, string> = {
  // HTTPS only, for two years, for this host alone: the zone may hold sites that still use HTTP.
  "Strict-Transport-Security": "max-age=63072000",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const CACHE_SECONDS = 60;

/** A snapshot this code can render, or null for anything else. */
export function readable(value: unknown): PublicSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  // Read from KV, so each field is checked as what it might be, not what the type says it is.
  const snapshot = value as Partial<Record<keyof PublicSnapshot, unknown>>;
  return snapshot.version === 1 &&
    typeof snapshot.generatedAt === "string" &&
    Array.isArray(snapshot.groups) &&
    Array.isArray(snapshot.incidents) &&
    Array.isArray(snapshot.maintenance) &&
    typeof snapshot.page === "object" &&
    snapshot.page !== null
    ? (value as PublicSnapshot)
    : null;
}

function html(body: string, status: number, cacheSeconds: number): Response {
  return new Response(body, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": `public, max-age=${String(cacheSeconds)}`,
    },
  });
}

export async function handle(
  request: Request,
  env: { SNAPSHOT: KVNamespace },
  now: number,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { ...SECURITY_HEADERS, Allow: "GET, HEAD" },
    });
  }
  const url = new URL(request.url);
  if (url.pathname !== "/") {
    return html(
      '<!doctype html><html lang="en"><meta charset="utf-8"><title>Not found</title><link rel="stylesheet" href="/assets/status.css"><main class="wrap"><p class="quiet">There’s nothing here. <a href="/">See the status page</a>.</p></main></html>',
      404,
      CACHE_SECONDS,
    );
  }
  let snapshot: PublicSnapshot | null = null;
  try {
    snapshot = readable(await env.SNAPSHOT.get(SNAPSHOT_KEY, "json"));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "snapshot_read_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  // A snapshot that passes the check above but still can't be rendered gets the page that says
  // status isn't available, never an error page.
  let page: string;
  try {
    page = renderPage(snapshot, now);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "snapshot_render_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    snapshot = null;
    page = renderPage(null, now);
  }
  return html(page, 200, snapshot === null ? 10 : CACHE_SECONDS);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // One cached page per path, whatever the query string, so it can't be used to skip the cache.
    const key = new Request(`${url.origin}${url.pathname}`, { method: "GET" });
    const cache = caches.default;
    let response =
      request.method === "GET" || request.method === "HEAD" ? await cache.match(key) : undefined;
    if (response === undefined) {
      response = await handle(request, env, Date.now());
      if (request.method === "GET" && response.ok) ctx.waitUntil(cache.put(key, response.clone()));
    }
    return request.method === "HEAD" ? new Response(null, response) : response;
  },
} satisfies ExportedHandler<{ SNAPSHOT: KVNamespace }>;
