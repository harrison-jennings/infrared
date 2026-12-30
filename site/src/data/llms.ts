// /llms.txt and /llms-full.txt (https://llmstxt.org): what infrared is, then every docs page in the
// sidebar's order, as an index with descriptions and as the pages in full.
import { COMPARE, PRODUCTS } from "./compare.ts";
import { DOCS, SIDEBAR, docsAddress, docsPath } from "./docs.ts";
import { pageMeta } from "./pages.ts";
import { SITE_URL, TAGLINE } from "./site.ts";

/** A docs page as the content collection holds it: its title and its markdown. */
export interface DocsEntry {
  title: string;
  body: string;
}

const ABOUT = [
  "# infrared",
  "",
  `> ${TAGLINE}`,
  "",
  "infrared is stack monitoring: one live map of each project, from commit and CI to deploy, runtime and live address, with the address checked every minute. It runs in your own Cloudflare account as two Workers, alerts by email through Resend, and is set up with a topology.yml in your repository. It's open source (MIT) and sends no telemetry.",
  "",
  `To install it with a coding agent, follow ${SITE_URL}/docs/install-with-an-agent/ step by step.`,
];

/** Each docs page's address and description, in the sidebar's order. */
function docsInOrder(): { file: string; address: string; slug: string; description: string }[] {
  const order = SIDEBAR.flatMap((group) =>
    group.items.flatMap((item) => ("slug" in item ? [item.slug] : [])),
  );
  return Object.entries(DOCS)
    .map(([file, page]) => {
      const path = docsPath(file);
      return {
        file,
        address: docsAddress(file),
        slug: path === "" ? "docs" : `docs/${path}`,
        description: page.description,
      };
    })
    .sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
}

export function llmsIndex(entries: ReadonlyMap<string, DocsEntry>): string {
  const docs = docsInOrder().map(({ slug, address, description }) => {
    const title = entries.get(slug)?.title ?? slug;
    return `- [${title}](${SITE_URL}${address}): ${description}`;
  });
  const compare = [
    `- [How infrared compares](${SITE_URL}/compare/): ${COMPARE.description}`,
    ...PRODUCTS.map(
      (product) =>
        `- [infrared vs ${product.name}](${SITE_URL}/compare/${product.slug}/): ${product.description}`,
    ),
  ];
  return [
    ...ABOUT,
    "",
    "## How it works",
    "",
    `- [How it works](${SITE_URL}/how-it-works/): ${pageMeta("/how-it-works/").description}`,
    "",
    "## Docs",
    "",
    ...docs,
    "",
    "## Compare",
    "",
    ...compare,
    "",
    "## Optional",
    "",
    `- [Topology builder](${SITE_URL}/builder/): build and check a topology.yml in the browser.`,
    `- [Changelog](${SITE_URL}/changelog/): what changed in each release.`,
    `- [All the docs in one file](${SITE_URL}/llms-full.txt)`,
    "",
  ].join("\n");
}

/** Links within the docs are site paths; in one file they need the full address. */
function absolute(markdown: string): string {
  return markdown.replace(/\]\((\/[^)]*)\)/g, `](${SITE_URL}$1)`);
}

export function llmsFull(entries: ReadonlyMap<string, DocsEntry>): string {
  const pages = docsInOrder().flatMap(({ slug, address }) => {
    const entry = entries.get(slug);
    return entry === undefined
      ? []
      : [`# ${entry.title}\n\n${SITE_URL}${address}\n\n${absolute(entry.body.trim())}\n`];
  });
  return [...ABOUT, "", ...pages].join("\n");
}
