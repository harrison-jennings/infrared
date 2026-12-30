import type { APIRoute } from "astro";
import { SITE_URL } from "../data/site.ts";

// Everything is open to search engines and AI crawlers, llms.txt included, except the search index
// (Pagefind's files, which no one should land on). The demo stays crawlable so crawlers see its
// noindex header (site/worker/index.ts): one that obeyed a Disallow would never fetch it, and could
// still list the address the home page links to.
export const GET: APIRoute = () =>
  new Response(
    [
      "User-agent: *",
      "Disallow: /pagefind/",
      "",
      `Sitemap: ${SITE_URL}/sitemap-index.xml`,
      "",
    ].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
