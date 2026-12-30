import { DEMO_POLICY } from "../../scripts/vite/content-security-policy.ts";

/**
 * The site's one script. Every request is a free static asset request except page loads under
 * /demo/ (wrangler.jsonc, run_worker_first), which come here so that:
 *
 * - a deep link into the demo, such as /demo/incidents/42, gets the demo's page and a 200. The
 *   demo routes in the browser, and on its own a static site can only answer with its 404 page;
 * - the demo's responses carry the demo's own headers. The site's _headers file doesn't apply to a
 *   script's responses, and the demo needs a different policy from the site's pages;
 * - Cloudflare leaves the demo's pages as they are. The zone's Web Analytics injects its script
 *   into the HTML it serves, which the demo's policy would block, and the demo sends nothing out.
 */

interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
}

/**
 * The demo's policy as a header: what its page's meta tag says (WebAssembly for the in-page
 * database, no outside requests), plus refusing to be framed, which a meta tag can't say.
 */
export const DEMO_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": `${DEMO_POLICY}; frame-ancestors 'none'`,
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=63072000",
  // The demo is the dashboard on sample data, not a page to find in search results.
  "X-Robots-Tag": "noindex",
};

/**
 * Adds `no-transform` to a response's Cache-Control, keeping what the assets set (how long it may
 * be cached), so Cloudflare doesn't change the response on its way out: no Web Analytics script.
 */
export function withoutTransforms(cacheControl: string | null): string {
  const directives = (cacheControl ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!directives.some((part) => part.toLowerCase() === "no-transform"))
    directives.push("no-transform");
  return directives.join(", ");
}

/** A path with no file extension in its last part: a page in the demo, not one of its files. */
const isPage = (pathname: string) => !/\.[a-z0-9]+$/i.test(pathname.split("/").pop() ?? "");

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let response = await env.ASSETS.fetch(request);
    if (response.status === 404 && isPage(new URL(request.url).pathname)) {
      const page = await env.ASSETS.fetch(new Request(new URL("/demo/", request.url), request));
      if (page.ok) response = new Response(page.body, { status: 200, headers: page.headers });
    }
    const answer = new Response(response.body, response);
    for (const [name, value] of Object.entries(DEMO_HEADERS)) answer.headers.set(name, value);
    answer.headers.set("Cache-Control", withoutTransforms(answer.headers.get("Cache-Control")));
    return answer;
  },
};
