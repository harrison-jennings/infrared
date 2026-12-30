// Takes the screenshots of the app from the demo, in both themes, so they always show the real
// dashboard: the website's, in site/src/assets/screens/, and the docs', in docs/images/.
// `npm run site:screenshots`, then commit what changed. Run it again when a page they show looks
// different. Name docs screenshots after it (`npm run site:screenshots -- control-node`) to take
// only those.
//
// Each screenshot is taken once for each width the site serves, with the browser drawing at that
// density, and saved as lossless WebP, which the site serves as it is (Screenshot.astro). Chromium
// dithers gradients as it draws them; lossy compression or resizing smooths that dither away and
// leaves visible steps between the colours.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import { build } from "esbuild";
import sharp from "sharp";

const PORT = 4176;
const BASE = `http://localhost:${String(PORT)}/demo/`;
const OUT = fileURLToPath(new URL("../src/assets/screens/", import.meta.url));
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const DOCS_OUT = `${ROOT}docs/images/`;
/** The docs' text column, Starlight's 45rem: a docs screenshot is shown at most this wide. */
const DOCS_WIDTH = 720;
/** The page's own background kept around each docs screenshot, in CSS px. */
const DOCS_MARGIN = 24;

/** What each page screenshot shows, 1440 by 900, and the widths the site serves it at. */
const SHOTS = [
  { name: "control", path: "./", widths: [1080, 2160] },
  { name: "incidents", path: "./incidents", widths: [720, 1440] },
] as const;

/**
 * How it works shows an open incident's Where to look: the whole panel at the site's content width
 * (1136 px), and on phones only what was happening at the same time.
 */
const PANELS = [
  { name: "incident", viewport: 1184, part: "#look-heading", widths: [1136, 2272] },
  { name: "incident-phone", viewport: 390, part: "#overlap-heading", widths: [356, 712] },
] as const;

/** One of the docs' screenshots: a part of a demo page, shown at most DOCS_WIDTH wide. */
interface DocShot {
  name: string;
  /**
   * The page, from the demo's root (`./monitors`), `incident` for the demo's inkwell incident, or
   * `status` for the public status page with the sample snapshot.
   */
  page: string;
  /** The page's width in CSS px, and its height (2400 by default). */
  viewport: number;
  height?: number;
  /** What to click once the page has loaded, as a Playwright locator: a node on the map, say. */
  click?: string;
  /** The part, as a Playwright locator: its left and right edges, and its top and bottom too... */
  box: string;
  /** ...unless these CSS selectors, inside it, give the top and the bottom. */
  from?: string;
  to?: string;
  /**
   * Everything else on the page is hidden, keeping the layout, so the margin shows only the page's
   * background. Off for a project on the map, whose frame and nodes are separate elements.
   */
  isolate?: false;
  /** The page's background kept around it, in CSS px; DOCS_MARGIN by default. */
  margin?: number;
  /** At most this tall, in CSS px, cut at the bottom: for a long list. */
  maxHeight?: number;
  /** A panel that opens over the page: its sticky and fixed parts stay where they are. */
  overlay?: true;
}

/** The docs' screenshots, each taken at 1x and 2x of the width it's shown at. */
const DOC_SHOTS: readonly DocShot[] = [
  {
    name: "incidents",
    page: "./incidents",
    viewport: 1440,
    box: ".incidents-page",
    from: ".incidents-page > .page-head",
    to: ".open-list",
  },
  {
    name: "incident-head",
    page: "incident",
    viewport: 1440,
    box: ".incident-page",
    to: ".stat-tiles",
  },
  {
    name: "incident-look",
    page: "incident",
    viewport: 1184,
    box: "section[aria-labelledby='look-heading']",
  },
  {
    name: "incident-timeline",
    page: "incident",
    viewport: 1440,
    box: "section[aria-labelledby='timeline-heading']",
  },

  // The Control Room
  { name: "control-status", page: "./", viewport: 1440, box: "section.status-strip" },
  { name: "control-incidents", page: "./", viewport: 1440, box: ".incident-columns" },
  {
    name: "control-map-tools",
    page: "./",
    viewport: 1440,
    box: "section.ecosystem",
    from: "#ecosystem-heading",
    to: "[role='search']",
  },
  {
    name: "control-project",
    page: "./",
    viewport: 1440,
    box: ".react-flow__node:has(.tframe):has-text('Inkwell')",
    isolate: false,
    margin: 0,
  },
  {
    name: "control-node",
    page: "./",
    viewport: 1440,
    height: 960,
    click: ".tn-name:text-is('Release')",
    box: ".nd-panel",
    overlay: true,
    margin: 0,
  },
  {
    name: "control-commit",
    page: "./",
    viewport: 1440,
    height: 960,
    click: ".react-flow__node:has(.tframe):has-text('Inkwell') >> text=Latest commit",
    box: ".nd-panel",
    overlay: true,
    margin: 0,
  },

  // Projects
  {
    name: "project-head",
    page: "./projects/inkwell",
    viewport: 1440,
    box: ".project-page",
    to: ".project-figures",
  },
  {
    name: "project-activity",
    page: "./projects/inkwell",
    viewport: 1440,
    box: "section.project-activity",
  },
  {
    name: "project-history",
    page: "./projects/inkwell",
    viewport: 1440,
    box: "section.history",
    maxHeight: 760,
  },

  // Monitors
  {
    name: "monitors",
    page: "./monitors",
    viewport: 1440,
    box: ".monitors-page",
    from: ".page-head",
    to: ".table-card",
  },
  {
    name: "monitors-heartbeats",
    page: "./monitors",
    viewport: 1440,
    box: "section[aria-labelledby='hb-heading']",
  },
  {
    name: "monitors-domains",
    page: "./monitors",
    viewport: 1440,
    box: "section[aria-labelledby='domains-heading']",
  },
  {
    name: "monitor-head",
    page: "./monitors/inkwell",
    viewport: 1440,
    box: ".monitor-page",
    to: ".stat-tiles",
  },
  {
    name: "monitor-response",
    page: "./monitors/inkwell",
    viewport: 1440,
    box: "section[aria-labelledby='response-heading']",
  },
  {
    name: "monitor-checked",
    page: "./monitors/inkwell",
    viewport: 1440,
    box: "section[aria-labelledby='checked-heading']",
  },
  {
    name: "summary",
    page: "./summary?window=30d",
    viewport: 1440,
    box: ".summary-page",
    to: "section[aria-labelledby='summary-monitors']",
  },

  // Maintenance
  {
    name: "maintenance-form",
    page: "./incidents",
    viewport: 1440,
    height: 1000,
    click: "button:has-text('Schedule maintenance')",
    box: ".maint-dialog",
    overlay: true,
    margin: 0,
  },
  { name: "maintenance-banner", page: "./incidents", viewport: 1440, box: "section.maint-banner" },
  { name: "maintenance-list", page: "./incidents", viewport: 1440, box: "section.maint-card" },

  // System
  {
    name: "system-overview",
    page: "./system",
    viewport: 1440,
    box: ".system-stack",
    to: ".section-tiles",
  },
  {
    name: "system-sources",
    page: "./system/sources",
    viewport: 1440,
    click: ".source-head:has-text('GitHub')",
    box: "section[aria-labelledby='sources-heading']",
  },
  {
    name: "system-reporter",
    page: "./system/sources",
    viewport: 1440,
    box: ".reporter-panel",
  },
  {
    name: "system-alerts",
    page: "./system/alerts",
    viewport: 1440,
    box: "section[aria-labelledby='alerts-heading']",
  },
  {
    name: "system-usage",
    page: "./system/usage",
    viewport: 1440,
    box: "section[aria-labelledby='usage-heading']",
  },

  // The public status page
  { name: "status-now", page: "status", viewport: 1280, box: "section[aria-labelledby='now-h']" },
  {
    name: "status-services",
    page: "status",
    viewport: 1280,
    box: "section[aria-labelledby='services-h']",
    to: "section.card",
  },
  { name: "status-past", page: "status", viewport: 1280, box: "section[aria-labelledby='past-h']" },
];

type Theme = "dark" | "light";

/** Where the public status page is served from in the browser, with its own files. */
const STATUS_ORIGIN = "http://status.test";
const STATUS_FILES = `${ROOT}status/public`;
const STATUS_TYPES: Record<string, string> = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
let statusHtml: string | undefined;

/**
 * The public status page as the status Worker renders it, from the sample snapshot of the demo's
 * topology. The renderer's imports name no extensions, so it's bundled first.
 */
async function statusPage(): Promise<string> {
  if (statusHtml !== undefined) return statusHtml;
  const bundled = await build({
    stdin: {
      contents:
        'export { renderPage } from "./status/src/render"; export { sampleSnapshot } from "./scripts/seed/status";',
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const source = bundled.outputFiles[0]?.text ?? "";
  const { renderPage, sampleSnapshot } = (await import(
    `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
  )) as typeof import("../../status/src/render") & typeof import("../../scripts/seed/status");
  const topology = JSON.parse(
    readFileSync(`${ROOT}src/generated/topology.json`, "utf8"),
  ) as import("../../src/shared/topology").CompiledTopology;
  const now = Date.now();
  statusHtml = renderPage(sampleSnapshot(topology, now), now);
  return statusHtml;
}

/** Opens the public status page, which follows the browser's colour scheme. */
async function openStatus(page: Page, theme: Theme): Promise<void> {
  const html = await statusPage();
  await page.route(`${STATUS_ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: html });
    const file = normalize(join(STATUS_FILES, path));
    if (!file.startsWith(STATUS_FILES)) return route.abort();
    try {
      await route.fulfill({
        contentType: STATUS_TYPES[extname(file)] ?? "application/octet-stream",
        body: readFileSync(file),
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(`${STATUS_ORIGIN}/`);
}

async function themed(browser: Browser, theme: Theme, width: number, scale: number) {
  const context = await browser.newContext({
    viewport: { width, height: 1000 },
    deviceScaleFactor: scale,
    reducedMotion: "reduce",
  });
  await context.addInitScript((value) => {
    localStorage.setItem("infrared.theme", value);
  }, theme);
  return context;
}

/** Saves a PNG capture as lossless WebP, as `name-theme-width.webp`. */
async function save(
  png: Buffer,
  name: string,
  theme: Theme,
  width: number,
  dir = OUT,
): Promise<void> {
  const image = sharp(png);
  const { width: actual } = await image.metadata();
  if (actual !== width)
    throw new Error(`${name}-${theme} came out ${String(actual)} px wide, not ${String(width)}`);
  const file = `${dir}${name}-${theme}-${String(width)}.webp`;
  await image.webp({ lossless: true, effort: 6 }).toFile(file);
  console.log(`wrote ${file}`);
}

/** Lets the page settle, then puts sticky and fixed parts back in the flow. */
async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(1_500);
  // The app's header and the demo's ribbon stay put as the page scrolls; here they'd cover the panel.
  await page.evaluate(() => {
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const { position } = getComputedStyle(element);
      if (position === "sticky" || position === "fixed") element.style.position = "relative";
    }
  });
}

/** Opens the demo's inkwell incident from the incidents page. */
async function openIncident(page: Page): Promise<void> {
  await page.goto(new URL("./incidents", BASE).href);
  await page
    .getByRole("link", { name: /inkwell\.example\.com is down/ })
    .first()
    .click();
  await page.locator("#look-heading").waitFor();
}

/** A docs screenshot's area of the page, in whole CSS px, with its margin. */
async function areaOf(page: Page, shot: DocShot) {
  const box = page.locator(shot.box).first();
  const edges = await box.boundingBox();
  if (edges === null) throw new Error(`${shot.name}: ${shot.box} isn't on the page`);
  const edge = async (selector: string | undefined, side: "top" | "bottom") =>
    selector === undefined
      ? side === "top"
        ? edges.y
        : edges.y + edges.height
      : box.evaluate(
          (element, [css, which]) => {
            const found = element.querySelector(css);
            if (found === null) throw new Error(`Nothing matches ${css}`);
            return found.getBoundingClientRect()[which];
          },
          [selector, side] as const,
        );
  const top = await edge(shot.from, "top");
  const bottom = await edge(shot.to, "bottom");
  const { scrolled, width } = await page.evaluate(() => ({
    scrolled: window.scrollY,
    width: document.documentElement.clientWidth,
  }));
  // A panel over the page is taken from the window, so it's measured from the window's top.
  const scrollY = shot.overlay === true ? 0 : scrolled;
  const margin = shot.margin ?? DOCS_MARGIN;
  const left = Math.max(0, edges.x - margin);
  const right = Math.min(width, edges.x + edges.width + margin);
  const y = Math.max(0, top + scrollY - margin);
  return {
    x: Math.round(left),
    y: Math.round(y),
    width: Math.round(right - left),
    height: Math.round(Math.min(shot.maxHeight ?? Infinity, bottom + scrollY + margin - y)),
  };
}

/** Opens a docs screenshot's page, laid out `viewport` px wide, and lets it settle. */
async function openShot(browser: Browser, theme: Theme, shot: DocShot, scale: number) {
  const context = await themed(browser, theme, shot.viewport, scale);
  const page = await context.newPage();
  await page.setViewportSize({ width: shot.viewport, height: shot.height ?? 2400 });
  if (shot.page === "incident") await openIncident(page);
  else if (shot.page === "status") await openStatus(page, theme);
  else {
    await page.goto(new URL(shot.page, BASE).href);
    // The navigation's incident count arrives with the page's data.
    await page.getByRole("link", { name: "Incidents, 2 open" }).waitFor();
  }
  if (shot.click !== undefined) await page.locator(shot.click).first().click();
  if (shot.overlay === true) await page.waitForTimeout(1_500);
  else await settle(page);
  // The demo gives its own address where the dashboard's goes, such as in a reporter's snippet:
  // here that's this machine, so the example dashboard's is shown instead.
  await page.evaluate(
    (local) => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.nodeValue?.includes(local) === true)
          node.nodeValue = node.nodeValue.replaceAll(local, "https://infrared.example.com");
      }
    },
    `https://localhost:${String(PORT)}`,
  );
  if (shot.isolate !== false) {
    // A docs screenshot is one part of the page, so everything else is hidden, keeping the layout:
    // its margin then shows only the page's background, never a neighbour or the app's header.
    await page
      .locator(shot.box)
      .first()
      .evaluate(
        (container, [from, to]) => {
          // The box's children from the one holding `from` to the one holding `to`, or the box.
          const children = [...container.children];
          const childOf = (selector: string | undefined, fallback: number) => {
            if (selector === undefined) return fallback;
            const found = container.querySelector(selector);
            return children.findIndex((child) => found !== null && child.contains(found));
          };
          const kept =
            from === undefined && to === undefined
              ? [container]
              : children.slice(childOf(from, 0), childOf(to, children.length - 1) + 1);
          // Below `to` is hidden too, where the child holding it holds more.
          const end = to === undefined ? null : container.querySelector(to);
          const below = end?.getBoundingClientRect().bottom ?? Infinity;
          for (const element of document.querySelectorAll<HTMLElement>("body *")) {
            const shown =
              kept.some(
                (part) => part === element || part.contains(element) || element.contains(part),
              ) &&
              (element.contains(end) || element.getBoundingClientRect().top < below);
            if (!shown) element.style.visibility = "hidden";
          }
        },
        [shot.from, shot.to] as const,
      );
  }
  return { context, page };
}

/**
 * Takes a docs screenshot at 1x and 2x of the width it's shown at, each drawn at the density that
 * makes it exactly that wide, so it's never resized.
 */
async function docShot(browser: Browser, theme: Theme, shot: DocShot) {
  const measuring = await openShot(browser, theme, shot, 1);
  const { width: cssWidth } = await areaOf(measuring.page, shot);
  await measuring.context.close();
  const shown = Math.min(cssWidth, DOCS_WIDTH);
  for (const scale of [1, 2]) {
    const width = shown * scale;
    const { context, page } = await openShot(browser, theme, shot, width / cssWidth);
    // A panel over the page is fixed to the window, so it's taken from the window as it is.
    const png = await page.screenshot({
      clip: await areaOf(page, shot),
      fullPage: shot.overlay !== true,
    });
    await save(png, shot.name, theme, width, DOCS_OUT);
    await context.close();
  }
}

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      if ((await fetch(BASE)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`The demo didn't start at ${BASE}`);
}

/** Docs screenshots named on the command line, to take only those. */
const only = process.argv.slice(2);
const unknown = only.filter((name) => !DOC_SHOTS.some((shot) => shot.name === name));
if (unknown.length > 0) throw new Error(`No docs screenshot is called ${unknown.join(", ")}`);
mkdirSync(OUT, { recursive: true });
mkdirSync(DOCS_OUT, { recursive: true });
const server = spawn("npm", ["run", "dev:demo", "--", "--port", String(PORT), "--strictPort"], {
  cwd: ROOT,
  stdio: "ignore",
  detached: true,
});

try {
  await waitForServer();
  const browser = await chromium.launch();
  for (const theme of ["dark", "light"] as const) {
    for (const shot of only.length === 0 ? SHOTS : []) {
      for (const width of shot.widths) {
        const context = await themed(browser, theme, 1440, width / 1440);
        const page = await context.newPage();
        await page.goto(new URL(shot.path, BASE).href);
        // The navigation's incident count arrives with the page's data.
        await page.getByRole("link", { name: "Incidents, 2 open" }).waitFor();
        // The demo's ribbon sits above the app; the site frames the screenshot itself, so the shot
        // starts below it.
        const ribbon = Math.ceil((await page.locator(".demo-bar").boundingBox())?.height ?? 0);
        await page.setViewportSize({ width: 1440, height: 900 + ribbon });
        await page.waitForTimeout(1_500);
        const png = await page.screenshot({ clip: { x: 0, y: ribbon, width: 1440, height: 900 } });
        await save(png, shot.name, theme, width);
        await context.close();
      }
    }

    for (const panel of only.length === 0 ? PANELS : []) {
      for (const width of panel.widths) {
        const context = await themed(browser, theme, panel.viewport, width / panel.widths[0]);
        const page = await context.newPage();
        await page.goto(new URL("./incidents", BASE).href);
        await page
          .getByRole("link", { name: /inkwell\.example\.com is down/ })
          .first()
          .click();
        await page.locator(panel.part).waitFor();
        await settle(page);
        const png = await page
          .locator(panel.part)
          .locator("xpath=ancestor::section[1]")
          .screenshot();
        await save(png, panel.name, theme, width);
        await context.close();
      }
    }
    for (const shot of DOC_SHOTS) {
      if (only.length === 0 || only.includes(shot.name)) await docShot(browser, theme, shot);
    }
  }
  await browser.close();
} finally {
  if (server.pid !== undefined) process.kill(-server.pid);
}
