// Copies the repository's documentation, changelog, schemas and icon into the site.
//
// docs/ and CHANGELOG.md are the one source: GitHub readers see the files themselves, and this site
// renders the same files. Nothing written here is committed (site/.gitignore), so the site can't
// drift from the repository. Run by the root package's site:sync, site:dev and site:build scripts.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS, docsAddress, docsPath } from "../src/data/docs.ts";
import { REPO_URL, SITE_URL, breadcrumbs } from "../src/data/site.ts";
import { cardPath, WIDTH_HEIGHT } from "../src/data/pages.ts";
import sharp from "sharp";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(site, "..");

// Every page in docs/ must be listed, so none is left out of the site or the sidebar.
function markdownFiles(folder: string): string[] {
  return readdirSync(join(repo, folder), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? markdownFiles(posix.join(folder, entry.name))
      : entry.name.endsWith(".md")
        ? [posix.join(folder, entry.name)]
        : [],
  );
}
for (const file of markdownFiles("docs")) {
  if (!(file.slice("docs/".length) in DOCS)) {
    throw new Error(`${file} isn't listed in site/src/data/docs.ts.`);
  }
}

/** A repository file → its site address, for links between pages. */
const pageAddress = new Map<string, string>(
  Object.keys(DOCS).map((file) => [`docs/${file}`, docsAddress(file)]),
);
pageAddress.set("CHANGELOG.md", "/changelog/");

/** A heading's anchor, as GitHub and Astro make it (github-slugger's rule). */
function slugOf(heading: string): string {
  return heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** The anchors a page's headings make, outside code blocks, with -1, -2 for repeats. */
const anchorCache = new Map<string, Set<string>>();
function anchorsOf(repoPath: string): Set<string> {
  const cached = anchorCache.get(repoPath);
  if (cached) return cached;
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let fence = false;
  for (const line of readFileSync(join(repo, repoPath), "utf8").split("\n")) {
    if (line.startsWith("```")) fence = !fence;
    const heading = fence ? null : /^#{1,6} (.+)$/.exec(line);
    if (!heading) continue;
    const base = slugOf(heading[1] ?? "");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${String(count)}`);
  }
  anchorCache.set(repoPath, anchors);
  return anchors;
}

/**
 * Rewrites a page's relative links: to another page, its site address; to any other file or folder
 * in the repository, its place on GitHub. A link to something that doesn't exist, or to a heading a
 * page doesn't have, stops the build.
 */
function rewriteLinks(markdown: string, from: string): string {
  return markdown.replace(/\]\(([^)\s]+)\)/g, (whole, target: string) => {
    if (/^[a-z]+:/i.test(target)) return whole;
    const [path = "", hash] = target.split("#");
    const anchor = hash ? `#${hash}` : "";
    const repoPath =
      path === ""
        ? from
        : posix.normalize(posix.join(posix.dirname(from), path)).replace(/\/$/, "");
    const address = pageAddress.get(repoPath);
    if (address && hash && !anchorsOf(repoPath).has(hash)) {
      throw new Error(`${from} links to ${target}, but ${repoPath} has no heading "${hash}".`);
    }
    if (path === "") return whole;
    if (address) return `](${address}${anchor})`;
    const onDisk = join(repo, repoPath);
    if (!repoPath.startsWith("..") && existsSync(onDisk)) {
      const kind = statSync(onDisk).isDirectory() ? "tree" : "blob";
      return `](${REPO_URL}/${kind}/main/${repoPath}${anchor})`;
    }
    throw new Error(`${from} links to ${target}, which doesn't exist in the repository.`);
  });
}

// The docs' screenshots, from site/scripts/screenshots.ts: `name-theme-width.webp` in docs/images/,
// one file for each width. Served as they are, never resized or re-encoded, which would smooth the
// gradients' dither into bands.
const imagesIn = join(repo, "docs/images");
const imagesOut = join(site, "public/generated/docs/images");
const IMAGES_ADDRESS = "/generated/docs/images";
const imageFiles = existsSync(imagesIn) ? readdirSync(imagesIn) : [];
const SHOT_FILE = /^(.+)-(dark|light)-(\d+)\.webp$/;
const imageHeights = new Map<string, number>();
for (const file of imageFiles) {
  if (!SHOT_FILE.test(file))
    throw new Error(`docs/images/${file} isn't named name-theme-width.webp.`);
  const { height } = await sharp(join(imagesIn, file)).metadata();
  imageHeights.set(file, height);
}
rmSync(imagesOut, { recursive: true, force: true });
mkdirSync(imagesOut, { recursive: true });
for (const file of imageFiles) copyFileSync(join(imagesIn, file), join(imagesOut, file));

/** One theme's copy of a screenshot: every width of it, as a linked, lazily loaded image. */
function themedImage(target: string, from: string, theme: "dark" | "light", alt: string): string {
  const repoPath = posix.normalize(posix.join(posix.dirname(from), target));
  const match = SHOT_FILE.exec(posix.basename(repoPath));
  if (posix.dirname(repoPath) !== "docs/images" || match?.[2] !== theme) {
    throw new Error(
      `${from} shows ${target}: its ${theme} image must be docs/images/name-${theme}-width.webp.`,
    );
  }
  const prefix = `${match[1] ?? ""}-${theme}-`;
  const widths = imageFiles
    .filter((file) => file.startsWith(prefix) && SHOT_FILE.exec(file)?.[1] === match[1])
    .map((file) => Number(SHOT_FILE.exec(file)?.[3]))
    .sort((a, b) => a - b);
  if (!widths.includes(Number(match[3])))
    throw new Error(`${from} shows ${target}, which doesn't exist.`);
  const shown = widths[0] ?? 0;
  const largest = widths.at(-1) ?? 0;
  const address = (width: number) => `${IMAGES_ADDRESS}/${prefix}${String(width)}.webp`;
  const height = Math.round(
    ((imageHeights.get(`${prefix}${String(largest)}.webp`) ?? 0) * shown) / largest,
  );
  return (
    `<a class="doc-shot theme-${theme}-only" href="${address(largest)}">` +
    `<img src="${address(largest)}" srcset="${widths.map((width) => `${address(width)} ${String(width)}w`).join(", ")}" ` +
    `sizes="(max-width: ${String(shown)}px) 100vw, ${String(shown)}px" width="${String(shown)}" height="${String(height)}" ` +
    `alt="${alt}" loading="lazy" decoding="async"></a>`
  );
}

/**
 * A screenshot is written once, as a <picture> GitHub shows in the reader's colour scheme:
 *
 *     <picture>
 *       <source media="(prefers-color-scheme: dark)" srcset="../images/incidents-dark-1440.webp">
 *       <img src="../images/incidents-light-1440.webp" alt="What it shows">
 *     </picture>
 *
 * The site has its own theme switch, so each becomes the site's two images, one per theme.
 */
function rewriteScreenshots(markdown: string, from: string): string {
  const PICTURE =
    /<picture>\s*<source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"\s*\/?>\s*<img src="([^"]+)" alt="([^"]+)"\s*\/?>\s*<\/picture>/g;
  // Fenced code blocks, such as an example of this format, stay as they are.
  return markdown
    .split(/(^```[^\n]*\n[\s\S]*?^```$)/m)
    .map((part) => {
      if (part.startsWith("```")) return part;
      const rewritten = part.replace(
        PICTURE,
        (_whole, dark: string, light: string, alt: string) =>
          themedImage(dark, from, "dark", alt) + themedImage(light, from, "light", alt),
      );
      // Inline code, such as `<picture>` in a sentence, is text.
      if (rewritten.replace(/`[^`\n]*`/g, "").includes("<picture")) {
        throw new Error(
          `${from} has a <picture> that isn't a screenshot as sync-content.ts expects.`,
        );
      }
      return rewritten;
    })
    .join("");
}

/** The first `# Title`, which Starlight renders itself, so it leaves the body. */
function splitTitle(markdown: string, file: string): { title: string; body: string } {
  const lines = markdown.split("\n");
  const at = lines.findIndex((line) => line.startsWith("# "));
  if (at === -1) throw new Error(`${file} has no "# Title" heading.`);
  const title = (lines[at] ?? "").slice(2).trim();
  return {
    title,
    body: lines
      .slice(at + 1)
      .join("\n")
      .trimStart(),
  };
}

const yaml = (value: unknown) => JSON.stringify(value);

function frontmatter(title: string, description: string, head: unknown[]): string {
  return [
    "---",
    `title: ${yaml(title)}`,
    `description: ${yaml(description)}`,
    `head: ${yaml(head)}`,
    "---",
    "",
  ].join("\n");
}

/** Markdown as plain text, for structured data: links keep their words, code and emphasis lose their marks. */
function plain(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The questions page as FAQ structured data: each "## Question" and the text under it. */
function faqData(body: string): object {
  const questions = body
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [question = "", ...answer] = section.split("\n");
      return {
        "@type": "Question",
        name: question.trim(),
        acceptedAnswer: { "@type": "Answer", text: plain(answer.join("\n")) },
      };
    });
  return { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: questions };
}

// Documentation pages.
const docsOut = join(site, "src/content/docs/docs");
rmSync(docsOut, { recursive: true, force: true });
mkdirSync(docsOut, { recursive: true });
for (const [file, { searchTitle, description }] of Object.entries(DOCS)) {
  const source = readFileSync(join(repo, "docs", file), "utf8");
  const { title, body } = splitTitle(source, `docs/${file}`);
  const path = docsPath(file);
  // infrared › Docs › this page, for search results; the Overview is Docs itself.
  const trail = breadcrumbs([
    ["infrared", `${SITE_URL}/`],
    ["Docs", `${SITE_URL}/docs/`],
    ...(path === "" ? [] : [[title, `${SITE_URL}${docsAddress(file)}`] as [string, string]]),
  ]);
  const card = `${SITE_URL}${cardPath(docsAddress(file))}`;
  const head = [
    { tag: "title", content: searchTitle },
    // Link previews show the same title as search results, not the short sidebar label.
    { tag: "meta", attrs: { property: "og:title", content: searchTitle } },
    { tag: "meta", attrs: { name: "twitter:title", content: searchTitle } },
    // Its card, drawn at build (src/pages/og/[...card].png.ts).
    { tag: "meta", attrs: { property: "og:image", content: card } },
    { tag: "meta", attrs: { property: "og:image:width", content: String(WIDTH_HEIGHT[0]) } },
    { tag: "meta", attrs: { property: "og:image:height", content: String(WIDTH_HEIGHT[1]) } },
    { tag: "meta", attrs: { name: "twitter:image", content: card } },
    { tag: "script", attrs: { type: "application/ld+json" }, content: JSON.stringify(trail) },
    ...(file === "faq.md"
      ? [
          {
            tag: "script",
            attrs: { type: "application/ld+json" },
            content: JSON.stringify(faqData(body)),
          },
        ]
      : []),
  ];
  // A folder's README is its index page: docs/connectors/README.md is /docs/connectors/.
  const out = join(docsOut, /(^|\/)README\.md$/.test(file) ? join(path, "index.md") : `${path}.md`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(
    out,
    frontmatter(title, description, head) +
      rewriteLinks(rewriteScreenshots(body, `docs/${file}`), `docs/${file}`),
  );
}

// The changelog, without its own title: the page supplies one.
const generated = join(site, "src/generated");
mkdirSync(generated, { recursive: true });
const changelog = readFileSync(join(repo, "CHANGELOG.md"), "utf8").replace(/^# Changelog\s*\n/, "");
writeFileSync(join(generated, "changelog.md"), rewriteLinks(changelog, "CHANGELOG.md"));

// The JSON schemas, at the address the topology schema's $id names, for editors to fetch.
const schemas = join(site, "public/schemas");
rmSync(schemas, { recursive: true, force: true });
mkdirSync(schemas, { recursive: true });
for (const name of ["topology.schema.json", "infrared.schema.json"]) {
  copyFileSync(join(repo, "config", name), join(schemas, name));
}

// The dashboard's icon, which is the site's too.
mkdirSync(join(site, "public/generated"), { recursive: true });
copyFileSync(join(repo, "public/favicon.svg"), join(site, "public/generated/favicon.svg"));

console.log(
  `synced ${String(Object.keys(DOCS).length)} docs pages, ${String(imageFiles.length)} screenshots, the changelog, 2 schemas and the icon`,
);
