// Every page's title, description and Open Graph card, by address. The site's own pages read their
// title and description from here, the docs from docs.ts, and the cards for both are drawn at build
// (pages/og/[...card].png.ts), so a page's preview always matches its head.
import { DOCS, docsAddress } from "./docs.ts";
import { COMPARE, PRODUCTS } from "./compare.ts";

export interface PageMeta {
  /** What search engines and the tab show. */
  title: string;
  description: string;
  /** The card's section and headline. */
  kicker: string;
  headline: string;
  /** The home page's card, which draws the map. */
  home?: boolean;
}

export const SITE_PAGES: Readonly<Record<string, PageMeta>> = {
  "/": {
    title: "infrared: self-hosted stack monitoring on Cloudflare Workers",
    description:
      "Your stack on one live map, from commit to live: deploys, scheduled jobs and domains, with sites checked every minute. In your own Cloudflare account.",
    kicker: "Ground control for your stack",
    headline: "Monitoring for your stack, on one live map",
    home: true,
  },
  "/how-it-works/": {
    title: "How infrared works: deploys, schedules, incidents and what changed | infrared",
    description:
      "How infrared follows each change from commit to live, what it reads, how often, what happens when something breaks, and what it shows around an incident.",
    kicker: "How it works",
    headline: "What infrared watches, and how it tells you",
  },
  "/builder/": {
    title: "Topology builder | infrared",
    description:
      "Build an infrared topology.yml with a form and a live map, and see which permissions it needs. Nothing leaves your browser.",
    kicker: "Topology builder",
    headline: "Build your topology.yml with a form and a live map",
  },
  "/changelog/": {
    title: "Changelog | infrared",
    description: "What's new in each infrared release, and what to do when you upgrade.",
    kicker: "Changelog",
    headline: "What's new in each release",
  },
  "/privacy/": {
    title: "Privacy | infrared",
    description:
      "What this site measures, and what an infrared install sends anywhere: nothing you didn't configure.",
    kicker: "Privacy",
    headline: "What this site measures, and what an install sends",
  },
  "/compare/": {
    title: COMPARE.title,
    description: COMPARE.description,
    kicker: "Compare",
    headline: "Stack monitoring, not just uptime",
  },
  ...Object.fromEntries(
    PRODUCTS.map((product) => [
      `/compare/${product.slug}/`,
      {
        title: product.title,
        description: product.description,
        kicker: "Compare",
        headline: `infrared vs ${product.name}`,
      },
    ]),
  ),
};

/** Every page with a card: the site's own and the docs. */
export function allPages(): Record<string, PageMeta> {
  const docs = Object.entries(DOCS).map(([file, page]): [string, PageMeta] => [
    docsAddress(file),
    {
      title: page.searchTitle,
      description: page.description,
      kicker: "Docs",
      headline: page.searchTitle.replace(/ \| infrared$/, ""),
    },
  ]);
  return { ...SITE_PAGES, ...Object.fromEntries(docs) };
}

/** The cards' size in pixels, as og/card.ts draws them. */
export const WIDTH_HEIGHT = [1200, 630] as const;

/** The card's file for a page's address: /og/home.png, /og/docs/install.png. */
export function cardPath(address: string): string {
  const path = address.replace(/^\/|\/$/g, "");
  return `/og/${path === "" ? "home" : path}.png`;
}

/** A site page's title and description, which must be listed above. */
export function pageMeta(address: string): PageMeta {
  const meta = SITE_PAGES[address];
  if (meta === undefined)
    throw new Error(`No title or description for ${address} in data/pages.ts`);
  return meta;
}
