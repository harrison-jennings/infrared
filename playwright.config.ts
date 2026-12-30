import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const DEMO_PORT = 4175;
const SITE_PORT = 4176;

/**
 * End-to-end tests drive the real web client in Chromium. Every /api request is answered by
 * fixtures in e2e/fixtures.ts, so tests are deterministic and never touch a database or network.
 * The demo's tests (e2e/demo.spec.ts) drive the in-browser demo instead, whose API is infrared's own
 * Worker code running in the page, and the topology builder's (e2e/builder.spec.ts) the website's
 * builder, with infrared's own compiler in the page.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: process.env.CI !== undefined,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: process.env.CI === undefined ? "list" : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${String(PORT)}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: ["demo.spec.ts", "builder.spec.ts", "seo.spec.ts"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "demo",
      testMatch: "demo.spec.ts",
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${String(DEMO_PORT)}/demo/` },
    },
    {
      name: "site",
      testMatch: ["builder.spec.ts", "seo.spec.ts"],
      use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${String(SITE_PORT)}` },
    },
  ],
  webServer: [
    {
      command: `npx vite --port ${String(PORT)} --strictPort`,
      url: `http://localhost:${String(PORT)}`,
      reuseExistingServer: process.env.CI === undefined,
      timeout: 60_000,
    },
    {
      command: `npm run dev:demo -- --port ${String(DEMO_PORT)} --strictPort`,
      url: `http://localhost:${String(DEMO_PORT)}/demo/`,
      reuseExistingServer: process.env.CI === undefined,
      timeout: 60_000,
    },
    {
      // Beside any dev server already running for the site, which holds Astro's lock.
      command: `npm run site:dev -- --port ${String(SITE_PORT)} --ignore-lock`,
      url: `http://localhost:${String(SITE_PORT)}/builder/`,
      reuseExistingServer: process.env.CI === undefined,
      timeout: 60_000,
    },
  ],
});
