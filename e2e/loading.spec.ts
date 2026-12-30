import { expect, test } from "@playwright/test";
import { mockApi } from "./fixtures";

test.describe("page loading", () => {
  test("reloads once when a page's code from an old release can't be fetched", async ({ page }) => {
    await mockApi(page);
    // Until the page reloads, it's the old release: its chunk for the Incidents page is gone.
    let documents = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documents += 1;
    });
    let refused = false;
    await page.route(/\/pages\/IncidentsPage\.tsx/, async (route) => {
      if (documents > 1) {
        await route.continue();
        return;
      }
      refused = true;
      await route.abort();
    });

    await page.goto("/");
    await page
      .locator("header nav")
      .getByRole("link", { name: /^Incidents/ })
      .click();

    await expect(page.locator(".stat-tiles")).toContainText("Open now1");
    expect(refused).toBe(true);
    expect(documents).toBe(2);
  });
});

test.describe("Control Room loading", () => {
  test("draws the verdict whole, once the summary, incidents and topology are all in", async ({
    page,
  }) => {
    await mockApi(page);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/topology$/, async (route) => {
      await held;
      await route.fallback();
    });

    const incidentsIn = page.waitForResponse(/\/api\/incidents$/);
    await page.goto("/");
    await expect(page.locator("main").getByRole("status")).toHaveText("Loading…");
    // The summary and incidents are in, but nothing draws until the topology is too.
    await incidentsIn;
    await expect(page.locator(".status-strip")).toHaveCount(0);
    await expect(page.locator(".incident-card, .ecosystem")).toHaveCount(0);

    release();
    await expect(page.getByRole("region", { name: "inkwell.example.com is down." })).toBeVisible();
    await expect(
      page.getByRole("img", { name: /Last 60 cycles: \d+ with failures/ }).locator(".cycle-cell"),
    ).toHaveCount(60);
  });

  test("opens again straight away from its last answers, then refreshes", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByRole("region", { name: "inkwell.example.com is down." })).toBeVisible();
    await page
      .locator("header nav")
      .getByRole("link", { name: /^Incidents/ })
      .click();
    await expect(page.locator(".stat-tiles")).toContainText("Open now1");

    // Coming back, its answers are slow; the page draws from what it showed last time.
    let asked = 0;
    await page.route(/\/api\/(topology|incidents)$/, async (route) => {
      asked += 1;
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await route.fallback();
    });
    await page.locator("header nav").getByRole("link", { name: "Control Room" }).click();
    await expect(page.getByRole("region", { name: "inkwell.example.com is down." })).toBeVisible({
      timeout: 1_000,
    });
    await expect(page.locator("main").getByRole("status")).toHaveCount(0);
    expect(asked).toBeGreaterThan(0);
  });
});
