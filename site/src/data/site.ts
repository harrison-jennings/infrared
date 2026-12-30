// Facts and addresses the site's pages share.

export const SITE_URL = "https://infrared.harrisonjennings.au";
export const REPO_URL = "https://github.com/harrison-jennings/infrared";

/**
 * What the install pages' "Copy setup prompt" button copies: one paragraph for a coding agent,
 * pointing it at the runbook (docs/install-with-an-agent.md).
 */
export const SETUP_PROMPT = `Install infrared for me: self-hosted stack monitoring in my own Cloudflare account. Follow the runbook at ${SITE_URL}/docs/install-with-an-agent/ step by step, and run each step's check before going on. Stop and ask me before anything only I can do (signing in, the Cloudflare and Resend dashboards, typing secrets), before anything that costs money, and before turning monitoring on. Never ask me to paste a secret into this chat.`;

/** The brand's line, as under the wordmark in the dashboard's header. */
export const BRAND_TAGLINE = "Ground control for your stack";

export const TAGLINE =
  "Open-source stack monitoring in your own Cloudflare account: one live map from commit to live, with your sites checked every minute.";

/**
 * Breadcrumb structured data for search results: [name, address] pairs from the home page down to
 * the page itself.
 */
export function breadcrumbs(trail: readonly (readonly [name: string, address: string])[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map(([name, item], index) => ({
      "@type": "ListItem",
      position: index + 1,
      name,
      item,
    })),
  };
}

/** A section of the site with a place in its header. */
export type Section = "how" | "compare" | "docs";

/** The header's places to look (components/SiteNav.astro), in the site's and the docs' headers. */
export const SITE_LINKS: readonly (readonly [Section, string, string])[] = [
  ["how", "How it works", "/how-it-works/"],
  ["compare", "Compare", "/compare/"],
  ["docs", "Docs", "/docs/"],
];
