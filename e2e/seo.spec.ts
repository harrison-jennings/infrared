import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { allPages, cardPath } from "../site/src/data/pages.ts";
import { DOCS, docsAddress } from "../site/src/data/docs.ts";
import { PRODUCTS } from "../site/src/data/compare.ts";

/*
 * What search engines and link previews read from the site, as Astro's dev server serves it: every
 * page's head and card, the structured data, llms.txt, and the comparison pages' accessibility. Also
 * the footer's year.
 */

const SITE = "https://infrared.harrisonjennings.au";
const meta = (page: Page, attribute: "name" | "property", key: string) =>
  page.locator(`head meta[${attribute}="${key}"]`).getAttribute("content");

test("every page has its title, description, canonical address and card", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  for (const [address, expected] of Object.entries(allPages())) {
    await page.goto(address);
    await expect(page, address).toHaveTitle(expected.title);
    expect(await meta(page, "name", "description"), address).toBe(expected.description);
    expect(await page.locator('head link[rel="canonical"]').getAttribute("href"), address).toBe(
      `${SITE}${address}`,
    );
    const card = `${SITE}${cardPath(address)}`;
    expect(await meta(page, "property", "og:image"), address).toBe(card);
    expect(await meta(page, "name", "twitter:image"), address).toBe(card);
    expect(await meta(page, "name", "twitter:card"), address).toBe("summary_large_image");
    const image = await request.get(cardPath(address));
    expect(image.status(), address).toBe(200);
    expect(image.headers()["content-type"], address).toBe("image/png");
    // A PNG's own size, from its header: 1200 × 630.
    const png = await image.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], address).toEqual([1200, 630]);
  }
});

/** The page's structured data, each block parsed. */
async function structured(page: Page): Promise<{ "@type": string }[]> {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  return blocks.map((block) => JSON.parse(block) as { "@type": string });
}

test("describes the product, the breadcrumbs and the questions as structured data", async ({
  page,
}) => {
  await page.goto("/");
  expect((await structured(page)).map((block) => block["@type"])).toContain("SoftwareApplication");

  await page.goto(`/compare/${PRODUCTS[0]?.slug ?? ""}/`);
  const trail = (await structured(page)).find(
    (block) => block["@type"] === "BreadcrumbList",
  ) as unknown as {
    itemListElement: { name: string }[];
  };
  expect(trail.itemListElement.map((item) => item.name)).toEqual([
    "infrared",
    "Compare",
    "infrared vs Better Stack",
  ]);

  await page.goto("/docs/faq/");
  const faq = (await structured(page)).find((block) => block["@type"] === "FAQPage") as unknown as {
    mainEntity: { name: string; acceptedAnswer: { text: string } }[];
  };
  expect(faq.mainEntity.length).toBeGreaterThan(5);
  expect(faq.mainEntity[0]?.name).toBe("What does it cost?");
  // Links keep their words and lose their markdown.
  expect(faq.mainEntity.map((question) => question.acceptedAnswer.text).join(" ")).not.toMatch(
    /\]\(|`/,
  );
});

test("lists every docs page and comparison in llms.txt, and has them in full in llms-full.txt", async ({
  request,
}) => {
  const index = await (await request.get("/llms.txt")).text();
  expect(index.startsWith("# infrared\n")).toBe(true);
  for (const file of Object.keys(DOCS))
    expect(index, file).toContain(`(${SITE}${docsAddress(file)})`);
  for (const product of PRODUCTS) expect(index).toContain(`(${SITE}/compare/${product.slug}/)`);
  const full = await (await request.get("/llms-full.txt")).text();
  for (const file of Object.keys(DOCS))
    expect(full, file).toContain(`\n${SITE}${docsAddress(file)}\n`);
  expect(full).not.toMatch(/\]\(\/(?!\/)/);
});

// The sitemap itself is written by Starlight at build, so the dev server these tests use has none.
test("lets crawlers in, but not to the search index, and names the sitemap", async ({
  request,
}) => {
  const robots = await (await request.get("/robots.txt")).text();
  const rules = robots.split("\n").filter((line) => line.startsWith("Disallow:"));
  expect(rules).toEqual(["Disallow: /pagefind/"]);
  expect(robots).toMatch(
    /^Sitemap: https:\/\/infrared\.harrisonjennings\.au\/sitemap-index\.xml$/m,
  );
});

test("links to llms.txt from the footer", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("contentinfo").getByRole("link", { name: "llms.txt" });
  await expect(link).toHaveAttribute("href", "/llms.txt");
  const response = await page.request.get("/llms.txt");
  expect(response.headers()["content-type"]).toContain("text/plain");
});

test("the footer's year is the visitor's, not the build's", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2040-06-15"));
  await page.goto("/");
  await expect(page.getByRole("contentinfo")).toContainText("© 2040 Harrison Jennings");
});

test("compares row by row, with a dash only where a product's pages list nothing", async ({
  page,
}) => {
  await page.goto("/compare/uptime-kuma/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("infrared vs Uptime Kuma");
  const row = page.getByRole("row", { name: /^Map of your stack/ });
  await expect(row.getByRole("cell").first()).toHaveText(
    "One live map, from commit to live address",
  );
  await expect(row.getByRole("cell").nth(1)).toContainText("Not listed");
  await expect(page.getByText(/^Checked on \d+ \w+ \d{4}/)).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test(`the comparison pages have no accessibility violations in the ${theme} theme`, async ({
    page,
  }) => {
    await page.addInitScript((value) => {
      localStorage.setItem("starlight-theme", value);
    }, theme);
    for (const address of [
      "/compare/",
      ...PRODUCTS.map((product) => `/compare/${product.slug}/`),
    ]) {
      await page.goto(address);
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        // As in accessibility.spec.ts: it reads the wordmark's dotless "ı" as a name that doesn't match.
        .disableRules(["label-content-name-mismatch"])
        .analyze();
      expect(
        results.violations.flatMap((violation) =>
          violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")}`),
        ),
        address,
      ).toEqual([]);
    }
  });
}
