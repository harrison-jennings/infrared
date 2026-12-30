import { expect, type Page, test } from "@playwright/test";
import { lowContrastText } from "./contrast";
import { FIXTURE, mockApi, type Scenario } from "./fixtures";

const toggle = (page: Page) => page.locator(".theme-toggle");
const theme = (page: Page) =>
  page.evaluate(() => document.documentElement.getAttribute("data-theme"));
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("infrared.theme"));
const themeColour = (page: Page) =>
  page.locator('meta[name="theme-color"]').getAttribute("content");

/** Chooses the light theme in this browser before the page loads. */
async function chooseLight(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("infrared.theme", "light");
  });
}

test.describe("theme", () => {
  test("starts dark on a first visit, whatever the system prefers", async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: "light" });
    const page = await context.newPage();
    await mockApi(page);
    await page.goto("/");

    expect(await theme(page)).toBe("dark");
    await expect(toggle(page)).toHaveAccessibleName("Switch to light mode");
    expect(await themeColour(page)).toBe("#04070a");
    expect(await stored(page)).toBeNull();
    await context.close();
  });

  test("switches between dark and light and remembers the choice", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");

    await toggle(page).click();
    expect(await theme(page)).toBe("light");
    await expect(toggle(page)).toHaveAccessibleName("Switch to dark mode");
    expect(await stored(page)).toBe("light");
    expect(await themeColour(page)).toBe("#f3f6f9");
    expect(
      await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor),
    ).toBe("rgb(243, 246, 249)");

    await page.reload();
    expect(await theme(page)).toBe("light");
    await expect(toggle(page)).toHaveAccessibleName("Switch to dark mode");

    await toggle(page).click();
    expect(await theme(page)).toBe("dark");
    expect(await stored(page)).toBe("dark");
    expect(await themeColour(page)).toBe("#04070a");
  });

  test("applies a saved choice before the page draws", async ({ page }) => {
    await chooseLight(page);
    // Record the theme at the moment the body is parsed, before any of the app's scripts run.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        // The body is missing until the parser reaches it.
        if (document.querySelector("body") === null) return;
        sessionStorage.setItem(
          "themeAtBody",
          document.documentElement.getAttribute("data-theme") ?? "none",
        );
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await mockApi(page);
    await page.goto("/");

    expect(await page.evaluate(() => sessionStorage.getItem("themeAtBody"))).toBe("light");
  });

  test("stays dark and still switches when storage is blocked", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("blocked");
        },
      });
    });
    await mockApi(page);
    await page.goto("/");

    expect(await theme(page)).toBe("dark");
    await toggle(page).click();
    expect(await theme(page)).toBe("light");
  });

  test("prints in the light theme and comes back to the one showing", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/incidents/${FIXTURE.RECOVERED_INCIDENT}`);

    await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
    expect(await theme(page)).toBe("light");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    expect(await theme(page)).toBe("dark");
    expect(await stored(page)).toBeNull();
  });

  test("keeps the mark's hot spot moving across theme changes", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");

    const clock = () =>
      page.evaluate(() => {
        const mark = document.querySelector<SVGSVGElement>("svg.hot-spot");
        return mark === null || mark.animationsPaused() ? -1 : mark.getCurrentTime();
      });
    await toggle(page).click();
    await toggle(page).click();
    const before = await clock();
    await page.waitForTimeout(400);
    expect(before).toBeGreaterThanOrEqual(0);
    expect(await clock()).toBeGreaterThan(before);
    await expect(page.locator(".hot-spot circle:visible")).toHaveCount(9);
  });

  test("cross-fades without turning when reduced motion is requested", async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await mockApi(page);
    await page.goto("/");

    const sun = page.locator(".theme-sun");
    expect(await sun.evaluate((element) => getComputedStyle(element).transform)).toBe("none");
    expect(await sun.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");
    await context.close();
  });
});

test.describe("light theme marks", () => {
  test("sets black and grey marks on a plain tile, and brand colours on their tint", async ({
    page,
  }) => {
    await chooseLight(page);
    await mockApi(page);
    await page.goto("/");

    const tile = (title: string) =>
      page
        .locator(`.tn-logo[title="${title}"]`)
        .first()
        .evaluate((element) => getComputedStyle(element).backgroundColor);
    // A tint of black would be grey; the plain tile is the inset surface.
    expect(await tile("GitHub")).toBe("rgb(246, 248, 251)");
    expect(await tile("Cloudflare Workers")).not.toBe("rgb(246, 248, 251)");
  });
});

/**
 * Every screen, in the light theme: text keeps WCAG AA contrast against what's behind it. A third
 * entry names the scenario a screen needs, such as a heartbeat that didn't report.
 */
const SCREENS: readonly [string, number, Scenario?][] = [
  ["/", 1440],
  ["/", 390],
  ["/?node=website-repo", 1440],
  ["/?node=website-build", 1440],
  ["/?node=website-worker", 1440],
  ["/?heartbeat=nightly-export", 1440],
  ["/?heartbeat=nightly-export", 390],
  ["/projects/website", 1440],
  ["/projects/website", 390],
  ["/projects/website", 1440, { heartbeatMissed: true }],
  ["/projects/website", 390, { heartbeatMissed: true }],
  ["/monitors", 1440],
  ["/monitors", 390],
  ["/monitors/website", 1440],
  ["/monitors/inkwell", 1440],
  ["/incidents", 1440],
  [`/incidents/${FIXTURE.OPEN_INCIDENT}`, 1440],
  [`/incidents/${FIXTURE.OPEN_INCIDENT}`, 390],
  [`/incidents/${FIXTURE.RECOVERED_INCIDENT}`, 1440],
  ["/incidents/nightly-export-incident", 1440],
  ["/incidents/nightly-export-incident", 390],
  ["/summary", 1440],
  ["/system", 1440],
  ["/system", 390],
  ["/system/sources?open=github", 1440],
  ["/system/sources?open=domains", 390],
  ["/system/alerts", 1440],
  ["/system/usage", 1440],
];

test.describe("light theme contrast", () => {
  for (const [path, width, scenario] of SCREENS) {
    const named = scenario?.heartbeatMissed === true ? " with a missed heartbeat" : "";
    test(`keeps text readable on ${path}${named} at ${String(width)} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await chooseLight(page);
      await mockApi(page, scenario);
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      // Measure what's left once things have faded in, not a frame of their entrance.
      await page.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
            .map((animation) => animation.finished),
        ),
      );
      expect(await page.evaluate(lowContrastText)).toEqual([]);
    });
  }
});
