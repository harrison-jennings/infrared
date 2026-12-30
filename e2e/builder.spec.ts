import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/*
 * The topology builder on the site (/builder/), as Astro's dev server serves it: infrared's own
 * compiler checking the draft in the page. Nothing is mocked, and nothing may leave the page.
 */

/** Fails the test if the page asks anything of another server. */
function stayInPage(page: Page): string[] {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "localhost") outside.push(request.url());
  });
  return outside;
}

const status = (page: Page) => page.locator(".steps .chip");
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
const step = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: new RegExp(`^(\\d )?${name}`) });
const yaml = (page: Page) => page.getByRole("textbox", { name: "topology.yml" });

test.beforeEach(async ({ page }) => {
  // Each test starts with no draft kept from another.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("started") === null) {
      localStorage.removeItem("infrared-builder");
      sessionStorage.setItem("started", "yes");
    }
  });
});

test("builds a topology from blank, flags what's wrong and downloads the file", async ({
  page,
}) => {
  const outside = stayInPage(page);
  await page.goto("/builder/");
  await expect(page.getByRole("heading", { name: "Topology builder" })).toBeVisible();
  await page.getByRole("button", { name: /^Start blank/ }).click();
  // Nothing's wrong before anything's been done.
  await expect(page.locator(".fissue")).toHaveCount(0);

  await field(page, "Name").fill("Lead Lens");
  // Typing "/" works, and a wrong shape says so on its field.
  await field(page, "GitHub repository").fill("/example-org/leadlens");
  await expect(page.locator(".fissue")).toContainText("owner/name");
  await field(page, "GitHub repository").fill("example-org/leadlens");
  await expect(page.locator(".fissue")).toHaveCount(0);
  await page.getByRole("button", { name: "Next: Map" }).click();

  await page.getByRole("button", { name: /Add how it deploys/ }).click();
  await page.getByText("Workers Builds", { exact: true }).click();
  await field(page, "Worker's name").fill("leadlens");
  await page.getByRole("button", { name: "Add after Deploy main" }).click();
  await page.getByRole("menuitem", { name: /Runtime/ }).click();
  await page.getByText("Cloudflare Workers", { exact: true }).click();
  await field(page, "Worker's name").fill("leadlens");
  await page.getByRole("button", { name: "Add after leadlens" }).last().click();
  await page.getByRole("menuitem", { name: /Endpoint/ }).click();
  await field(page, "Name on the map").fill("leadlens.example.com");
  await page.getByRole("switch", { name: /Check it every minute/ }).click();
  await field(page, "Address").fill("leadlens.example.com");
  await field(page, "Address").blur();
  await expect(field(page, "Address")).toHaveValue("leadlens.example.com/");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  // The runtime reads its version from Cloudflare, so the account is still to set.
  await expect(status(page)).toHaveText("1 to finish");

  await step(page, "Settings").click();
  await field(page, "Account ID").fill("abc");
  await expect(page.locator(".fissue")).toContainText("32 characters");
  await field(page, "Account ID").fill("0123456789abcdef0123456789abcdef");
  await expect(status(page)).toHaveText("Topology valid");

  await step(page, "Review").click();
  await expect(page.getByText("Topology valid.")).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download topology.yml" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("topology.yml");
  const file = readFileSync(await download.path(), "utf8");
  expect(file).toContain("repository: example-org/leadlens");
  expect(file).toContain("accountId: 0123456789abcdef0123456789abcdef");
  expect(file).toContain("url: https://leadlens.example.com/");

  // The draft is kept in this browser.
  await page.reload();
  await expect(status(page)).toHaveText("Topology valid");
  expect(outside).toEqual([]);
});

test("checks a file as it's edited, and keeps its comments when the form changes it", async ({
  page,
}) => {
  await page.goto("/builder/");
  await page.locator('input[type="file"]').setInputFiles("config/topology.example.yml");
  await expect(status(page)).toHaveText("Topology valid");
  await expect(yaml(page)).toHaveValue(/# A neutral example topology/);

  // A form edit changes the file in place.
  await step(page, "Projects").click();
  await page.getByRole("button", { name: /^Example site/ }).click();
  await field(page, "Name").fill("Example website");
  await page.getByRole("tab", { name: /YAML/ }).click();
  await expect(yaml(page)).toHaveValue(/label: Example website/);
  await expect(yaml(page)).toHaveValue(/# A neutral example topology/);

  // An edit in the file is checked line by line.
  const text = await yaml(page).inputValue();
  await yaml(page).fill(text.replace("version: 1", "version: 2"));
  await expect(status(page)).toHaveText(/to fix/);
  await expect(page.locator(".ygutter li[data-issue]")).toHaveCount(1);
  await yaml(page).fill(`${text}\nprojects: [unclosed\n`);
  await expect(status(page)).toHaveText("YAML doesn't parse");
});

test("opens the example from How it works, asking before it replaces a draft", async ({ page }) => {
  await page.goto("/how-it-works/");
  await page.getByRole("link", { name: "Open in the builder →" }).click();
  await expect(page).toHaveURL(/\/builder\/$/);
  await expect(status(page)).toHaveText("Topology valid");
  await expect(page.getByRole("button", { name: /^Repository inkwell/ })).toBeVisible();

  await step(page, "Projects").click();
  await field(page, "Name").fill("Inkwell 2");
  await page.goto("/builder/?example=inkwell");
  await expect(page.getByRole("alertdialog", { name: "Replace your draft" })).toContainText(
    "the example",
  );
  await page.getByRole("button", { name: "Keep my draft" }).click();
  await step(page, "Projects").click();
  await expect(field(page, "Name")).toHaveValue("Inkwell 2");
});

test("opens the demo's topology, with all seven projects, as valid", async ({ page }) => {
  await page.goto("/builder/");
  await page.getByRole("button", { name: "Full demo topology" }).click();
  await expect(status(page)).toHaveText("Topology valid");
  await expect(page.locator(".tframe")).toHaveCount(7);
});

test("works on a phone: the map top to bottom, and a node in a sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/builder/?example=inkwell");
  await page.locator(".pnode", { hasText: "Release" }).click();
  const sheet = page.getByRole("dialog", { name: "Release" });
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

for (const theme of ["dark", "light"] as const) {
  test(`has no accessibility violations in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem("starlight-theme", value);
    }, theme);
    await page.goto("/builder/?example=inkwell");
    await expect(status(page)).toHaveText("Topology valid");
    const scan = async () => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        // As in accessibility.spec.ts: experimental, and it reads the map cards' rich text and the
        // wordmark's dotless "ı" as names that don't match.
        .disableRules(["label-content-name-mismatch"])
        .analyze();
      return results.violations.flatMap((violation) =>
        violation.nodes.map((node) => `${violation.id}: ${node.target.join(" ")}`),
      );
    };
    // A node's panel with its options open, then Settings, then the file.
    await page.getByRole("button", { name: /^inkwell\.example\.com/ }).click();
    await page.locator("details summary", { hasText: "How it's checked" }).click();
    expect(await scan()).toEqual([]);
    await step(page, "Settings").click();
    expect(await scan()).toEqual([]);
    await page.getByRole("tab", { name: /YAML/ }).click();
    expect(await scan()).toEqual([]);
  });
}
