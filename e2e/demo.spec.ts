import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/*
 * The in-browser demo, as built by vite.demo.config.ts: infrared's own Worker code answering the
 * dashboard's API in the page, over the demo topology's sample data. Nothing is mocked here.
 */

/** Fails the test if the page asks anything of another server. */
function stayInPage(page: Page): string[] {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname !== "localhost") outside.push(request.url());
  });
  return outside;
}

/** Moves the page's clock on in small steps, letting each step's work finish before the next. */
async function advance(page: Page, ms: number): Promise<void> {
  for (let done = 0; done < ms; done += 1_000) {
    await page.clock.fastForward(1_000);
    await page.waitForTimeout(25);
  }
}

test("shows the sample story, with the demo's ribbon and no links out", async ({ page }) => {
  const outside = stayInPage(page);
  await page.goto("./");

  const ribbon = page.locator(".demo-bar");
  await expect(ribbon).toContainText("simulated data");
  await expect(ribbon.getByRole("link", { name: "Get infrared" })).toHaveAttribute(
    "href",
    "/docs/install/",
  );
  await expect(page.getByRole("heading", { name: "inkwell.example.com is down." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Incidents, 2 open" })).toBeVisible();

  await page.goto("./projects/atlas");
  await expect(page.getByText("example-org/atlas-web")).toBeVisible();
  await expect(page.locator('a[target="_blank"]')).toHaveCount(0);
  expect(outside).toEqual([]);
});

test("checks a monitor on demand against the simulated network", async ({ page }) => {
  await page.goto("./monitors/atlas-site");
  await page.getByRole("button", { name: "Check again now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Responding" })).toContainText(
    "Responding normally",
  );

  await page.goto("./monitors/inkwell");
  await page.getByRole("button", { name: "Check again now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Still failing" })).toContainText(
    "The connection failed before any response",
  );
});

test("runs a monitoring cycle each minute", async ({ page }) => {
  // Each second of the page's clock redraws the app, which takes a while on CI's machines.
  test.setTimeout(90_000);
  await page.clock.install({ time: Date.now() });
  await page.goto("./");
  await expect(page.getByText("inkwell.example.com is down.")).toBeVisible();
  // At least one minute boundary passes. Without a cycle, the last would be over a minute ago.
  await advance(page, 90_000);
  await expect(page.getByText(/Last cycle (just now|\d+ s ago)/)).toBeVisible();
  await expect(page.getByText("inkwell.example.com is down.")).toBeVisible();
});

test("reads Sandbox's Vercel deploys from GitHub, with its pull request's preview", async ({
  page,
}) => {
  await page.goto("./");
  const deploy = page.locator('[data-id="sandbox-build"]');
  await expect(deploy).toContainText("Vercel");
  await expect(deploy).not.toContainText("reported");
  await expect(deploy).toContainText(/Deployed [0-9a-f]{7}/);
  await deploy.click();
  await expect(page.getByText("Open run on vercel.com")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator('[data-id="sandbox-repo"]').click();
  await expect(page.getByText("Add a dark mode")).toBeVisible();
  await expect(page.getByText("sandbox-k3j9x2m1q-example-team.vercel.app")).toBeVisible();
});

test("leaves out the failure drill", async ({ page }) => {
  await page.goto("./system");
  await expect(page.getByText("Ready · 1 recipient")).toBeVisible();
  await expect(page.getByText(/drill/i)).toHaveCount(0);

  await page.goto("./system/alerts");
  await expect(page.getByRole("heading", { name: "Alerts" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Failure drill" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Simulate incident" })).toHaveCount(0);
});

test("finds no accessibility problems in either theme", async ({ page }) => {
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => {
      localStorage.setItem("infrared.theme", value);
    }, theme);
    await page.goto("./");
    await expect(page.getByRole("link", { name: "Incidents, 2 open" })).toBeVisible();
    await page.evaluate(async () => {
      const finite = document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
      await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .disableRules(["label-content-name-mismatch"])
      .analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  }
});
