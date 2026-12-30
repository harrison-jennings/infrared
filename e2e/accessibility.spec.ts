import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { mockApi } from "./fixtures";

/** Every view, with the fixture's open and recovered incidents and a map panel open. */
const VIEWS = [
  "/",
  "/?node=website-build",
  "/projects/website",
  "/monitors",
  "/monitors/website",
  "/incidents",
  "/incidents/inkwell-site",
  "/incidents/docs-site",
  "/summary",
  "/system",
  "/system/sources",
  "/system/alerts",
  "/system/usage",
  "/nowhere",
];

/** What WCAG 2.2 AA asks of a page that a machine can check. */
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/*
 * label-content-name-mismatch is left out. It's experimental in axe, and compares all the text in a
 * rich link (a map card's kind, tool, name, state and time) with its name. WCAG 2.5.3 asks only that
 * the name contain the visible label, and each does: "Deploy main", "www.example.com", "Today". The
 * wordmark's dotless "ı" also reads to it as a different word from "infrared".
 */
async function violations(page: Page): Promise<string[]> {
  // Measure what's left once things have faded in, not a frame of their entrance. An animation
  // cancelled by a re-render rejects rather than finishing, so wait in rounds for whatever is
  // still running, including anything that replaced it.
  await page.evaluate(async () => {
    for (let round = 0; round < 10; round += 1) {
      const running = document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getTiming().iterations !== Infinity &&
            animation.playState !== "finished",
        );
      if (running.length === 0) return;
      await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
    }
  });
  const results = await new AxeBuilder({ page })
    .withTags(RULES)
    .disableRules(["label-content-name-mismatch"])
    .analyze();
  return results.violations.flatMap((violation) =>
    violation.nodes.map(
      (node) =>
        `${violation.id}: ${node.target.join(" ")} (${node.failureSummary?.split("\n")[1]?.trim() ?? ""})`,
    ),
  );
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`accessibility in the ${theme} theme`, () => {
    for (const view of VIEWS) {
      test(`finds nothing on ${view}`, async ({ page }) => {
        await page.addInitScript((value) => {
          localStorage.setItem("infrared.theme", value);
        }, theme);
        await mockApi(page);
        await page.goto(view);
        await expect(page.locator("main")).toBeVisible();
        await page.waitForLoadState("networkidle");
        expect(await violations(page)).toEqual([]);
      });
    }
  });
}

test("keeps keyboard focus inside a map panel until it closes", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const opener = page.getByRole("link", { name: /^Runtime website, Cloudflare Workers/ });
  await opener.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "website" });
  const close = panel.getByRole("button", { name: "Close" });
  await expect(close).toBeFocused();

  for (let step = 0; step < 40; step++) {
    await page.keyboard.press("Tab");
    expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await close.focus();
  await page.keyboard.press("Shift+Tab");
  expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await expect(close).not.toBeFocused();

  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(opener).toBeFocused();
});
