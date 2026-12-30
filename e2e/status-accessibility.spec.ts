import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { sampleSnapshot } from "../scripts/seed/status";
import type { CompiledTopology } from "../src/shared/topology";
import { renderPage } from "../status/src/render";

/** The public status page, rendered from the sample snapshot and served with its own files. */
const ORIGIN = "http://status.test";
const ASSETS = "status/public";
const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const topology = JSON.parse(
  readFileSync("src/generated/topology.json", "utf8"),
) as CompiledTopology;

for (const colorScheme of ["dark", "light"] as const) {
  for (const width of [1280, 390]) {
    test(`the status page finds nothing in the ${colorScheme} scheme at ${String(width)} px`, async ({
      page,
    }) => {
      const now = Date.now();
      await page.route(`${ORIGIN}/**`, async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === "/") {
          await route.fulfill({
            contentType: "text/html",
            body: renderPage(sampleSnapshot(topology, now), now),
          });
          return;
        }
        const file = normalize(join(ASSETS, path));
        if (!file.startsWith(ASSETS)) return route.abort();
        try {
          await route.fulfill({
            contentType: TYPES[extname(file)] ?? "application/octet-stream",
            body: readFileSync(file),
          });
        } catch {
          await route.fulfill({ status: 404 });
        }
      });
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${ORIGIN}/`);
      // Open every incident and window, so their contents are checked too.
      await page.locator("details").evaluateAll((all) => {
        for (const element of all) (element as HTMLDetailsElement).open = true;
      });
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        .analyze();
      expect(
        results.violations.flatMap((violation) =>
          violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")}`),
        ),
      ).toEqual([]);
    });
  }
}
