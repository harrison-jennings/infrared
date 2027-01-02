import { expect, type Page, test } from "@playwright/test";
import type { ChangeDetailResponse, NodeDetailResponse } from "../src/shared/api";
import { FIXTURE, mockApi } from "./fixtures";

/** The fixture topology with a runtime's bindings and a repository's failed scheduled workflow. */
async function withAttachments(page: Page): Promise<void> {
  const body = structuredClone(FIXTURE.topology);
  const project = body.projects[0];
  // Three and a half hours, away from the boundary between "3 h" and "4 h".
  const ended = FIXTURE.before(3.5 * 3_600_000);
  for (const node of project?.nodes ?? []) {
    if (node.id === "website-worker") {
      node.attached = [
        {
          kind: "binding",
          id: "website-worker:binding:d1:SESSIONS_DB",
          type: "d1",
          name: "SESSIONS_DB",
          providerStatus: node.providerStatus,
        },
        {
          kind: "cron",
          id: "website-worker:cron:17 1,14 * * *",
          schedule: "17 1,14 * * *",
          heartbeat: null,
        },
      ];
    }
    if (node.id === "website-repo") {
      node.attached = [
        {
          kind: "workflow",
          id: "website-repo:workflow:Weekly link check",
          name: "Weekly link check",
          state: "failed",
          at: ended,
          url: "https://github.com/example-org/website/actions/runs/88",
          missedDue: null,
          providerStatus: [],
        },
        {
          kind: "workflow",
          id: "website-repo:workflow:Weekly spec check",
          name: "Weekly spec check",
          state: "passed",
          at: FIXTURE.before(13.5 * 86_400_000),
          url: "https://github.com/example-org/website/actions/runs/70",
          missedDue: FIXTURE.before(6.5 * 86_400_000),
          providerStatus: [],
        },
      ];
    }
  }
  project?.items.push(
    { kind: "scheduled-failed", node: "website-repo", label: "Weekly link check", at: ended },
    {
      kind: "scheduled-missed",
      node: "website-repo",
      label: "Weekly spec check",
      due: FIXTURE.before(6.5 * 86_400_000),
    },
  );
  await page.route("**/api/topology", (route) =>
    route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
  );
  await page.route("**/api/nodes/website-repo", async (route) => {
    const detail: NodeDetailResponse | undefined = structuredClone(
      FIXTURE.nodeDetails["website-repo"],
    );
    if (detail?.repository != null) {
      const scheduledRun = (
        id: number,
        name: string,
        state: "passed" | "failed",
        start: string,
        byHand = false,
      ) => ({
        id: `actions:${String(id)}:1`,
        node: "website-repo",
        kind: "scheduled" as const,
        name,
        number: id,
        state,
        branch: "main",
        startedAt: start,
        endedAt: new Date(Date.parse(start) + 120_000).toISOString(),
        sha: null,
        steps: [],
        failedStep: null,
        errors: [],
        url: `https://github.com/example-org/website/actions/runs/${String(id)}`,
        version: null,
        reference: { kind: "run" as const, id: `#${String(id)}` },
        message: null,
        commitUrl: null,
        ...(byHand ? { byHand: true as const } : {}),
      });
      const weeks = [41.5, 34.5, 27.5, 20.5, 13.5].map((days) => FIXTURE.before(days * 86_400_000));
      detail.repository.scheduled = [
        {
          name: "Weekly link check",
          latest: scheduledRun(
            88,
            "Weekly link check",
            "failed",
            new Date(Date.parse(ended) - 120_000).toISOString(),
          ),
          recent: [],
          everyMs: null,
          missedDue: null,
        },
        {
          name: "Weekly spec check",
          // Run by hand since its schedule stopped, which never hides the miss.
          latest: scheduledRun(
            75,
            "Weekly spec check",
            "passed",
            FIXTURE.before(86_400_000 + 120_000),
            true,
          ),
          recent: weeks.map((startedAt) => ({ state: "passed" as const, startedAt })),
          everyMs: 7 * 86_400_000,
          missedDue: FIXTURE.before(6.5 * 86_400_000),
        },
        {
          name: "Dependency audit",
          latest: scheduledRun(
            92,
            "Dependency audit",
            "passed",
            FIXTURE.before(2 * 86_400_000 + 120_000),
            true,
          ),
          recent: [],
          everyMs: null,
          missedDue: null,
        },
      ];
    }
    await route.fulfill({ json: detail });
  });
}

/**
 * The fixture topology with Inkwell's Release path: a failed run, one listing matching, and one
 * behind, or with the release not listed there yet.
 */
async function withListings(
  page: Page,
  { npm = false, openVsx = "behind" }: { npm?: boolean; openVsx?: "behind" | "pending" } = {},
): Promise<void> {
  const body = structuredClone(FIXTURE.topology);
  const project = body.projects.find((candidate) => candidate.id === "inkwell");
  if (project === undefined) throw new Error("no Inkwell project");
  const ended = FIXTURE.before(12.5 * 60_000);
  project.nodes.push(
    {
      id: "inkwell-release",
      kind: "delivery",
      label: "Release",
      pipeline: "github-actions",
      schedules: [],
      source: null,
      reportedBy: null,
      tool: null,
      providers: [],
      state: null,
      providerStatus: [],
      delivery: { line: "deploy", state: "failed", sha: "4d7e2b9".padEnd(40, "0"), at: ended },
      attached: [],
      checks: null,
    },
    {
      id: "inkwell-vscode",
      kind: "listing",
      label: "atlas.inkwell",
      marketplace: "vscode-marketplace",
      extension: "atlas.inkwell",
      state: null,
      providerStatus: [],
      delivery: {
        line: "listing",
        state: "matches",
        version: "1.1.8",
        release: "v1.1.8",
        at: FIXTURE.before(10 * 60_000),
      },
      attached: [],
      checks: null,
    },
    {
      id: "inkwell-openvsx",
      kind: "listing",
      label: "atlas/inkwell",
      marketplace: "open-vsx",
      extension: "atlas.inkwell",
      state: null,
      providerStatus: [],
      delivery: {
        line: "listing",
        state: openVsx,
        version: "1.1.7",
        release: "v1.1.8",
        at: FIXTURE.before(13 * 86_400_000),
      },
      attached: [],
      checks: null,
    },
  );
  project.edges.push(
    { from: "inkwell-repo", to: "inkwell-release", relationship: "deploys-through" },
    { from: "inkwell-release", to: "inkwell-vscode", relationship: "publishes" },
    { from: "inkwell-release", to: "inkwell-openvsx", relationship: "publishes" },
  );
  if (npm) {
    project.nodes.push({
      id: "inkwell-npm",
      kind: "listing",
      label: "@atlas/inkwell-cli",
      marketplace: "npm",
      package: "@atlas/inkwell-cli",
      state: null,
      providerStatus: [],
      delivery: {
        line: "listing",
        state: "matches",
        version: "1.1.8",
        release: "v1.1.8",
        at: FIXTURE.before(10 * 60_000),
      },
      attached: [],
      checks: null,
    });
    project.edges.push({ from: "inkwell-release", to: "inkwell-npm", relationship: "publishes" });
  }
  project.items.push({
    kind: "deploy-failed",
    node: "inkwell-release",
    label: "Release",
    at: ended,
  });
  if (openVsx === "behind") {
    project.items.push({
      kind: "listing-behind",
      node: "inkwell-openvsx",
      label: "Open VSX",
      release: "v1.1.8",
    });
  }
  const sha = "4d7e2b9".padEnd(40, "0");
  project.latestChange = {
    sha,
    committedAt: FIXTURE.before(16.5 * 60_000),
    stages: { ci: "passed", deploy: null, version: null, check: null, release: "failed" },
  };
  await page.route(`**/api/changes/inkwell/${sha}`, (route) =>
    route.fulfill({
      json: {
        project: { id: "inkwell", label: "Inkwell" },
        sha,
        message: "Lint subject lines longer than the preview pane",
        author: "Example Author",
        committedAt: FIXTURE.before(16.5 * 60_000),
        branch: "main",
        url: `https://github.com/example-org/inkwell/commit/${sha}`,
        stages: { ci: "passed", deploy: null, version: null, check: null, release: "failed" },
        live: { serving: 0, of: 0 },
        published: { listed: 1, of: 2 },
        nodes: [
          {
            kind: "listing",
            node: "inkwell-vscode",
            label: "atlas.inkwell",
            version: "1.1.8",
            listed: true,
            live: "1.1.8",
            waiting: false,
          },
          {
            kind: "listing",
            node: "inkwell-openvsx",
            label: "atlas/inkwell",
            version: "1.1.8",
            listed: false,
            live: "1.1.7",
            waiting: false,
          },
        ],
        connector: {
          name: "GitHub",
          lastReadAt: null,
          lastWebhookAt: null,
          fresh: true,
          reported: false,
        },
      } satisfies ChangeDetailResponse,
    }),
  );
  await page.route("**/api/topology", (route) =>
    route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
  );
  const detail: NodeDetailResponse = {
    node: "inkwell-openvsx",
    connector: {
      name: "Listings",
      lastReadAt: FIXTURE.before(2 * 60_000),
      lastWebhookAt: null,
      fresh: true,
      reported: false,
    },
    delivery: null,
    repository: null,
    runtime: null,
    listing: {
      line: {
        line: "listing",
        state: openVsx,
        version: "1.1.7",
        release: "v1.1.8",
        at: FIXTURE.before(13 * 86_400_000),
      },
      url: "https://open-vsx.org/extension/atlas/inkwell",
      version: "1.1.7",
      publishedAt: FIXTURE.before(13 * 86_400_000),
      release: {
        tag: "v1.1.8",
        publishedAt: FIXTURE.before(14.5 * 60_000),
        url: "https://github.com/example-org/inkwell/releases/tag/v1.1.8",
      },
      stopped: {
        id: "actions:32:1",
        node: "inkwell-release",
        kind: "deploy",
        name: "Release",
        number: 32,
        state: "failed",
        branch: "main",
        startedAt: FIXTURE.before(15.5 * 60_000),
        endedAt: ended,
        sha: "4d7e2b9".padEnd(40, "0"),
        steps: [],
        failedStep: "publish to Open VSX · Publish",
        errors: ["Error: The Personal Access Token is no longer valid"],
        url: "https://github.com/example-org/inkwell/actions/runs/32",
        version: null,
        reference: { kind: "run", id: "#32" },
        message: null,
        commitUrl: null,
      },
      releases: [
        {
          tag: "v1.1.8",
          publishedAt: FIXTURE.before(14.5 * 60_000),
          url: null,
          listed: false,
        },
        { tag: "v1.1.7", publishedAt: FIXTURE.before(13.5 * 86_400_000), url: null, listed: true },
      ],
      siblings: [
        {
          node: "inkwell-vscode",
          label: "atlas.inkwell",
          marketplace: "VS Code Marketplace",
          line: {
            line: "listing",
            state: "matches",
            version: "1.1.8",
            release: "v1.1.8",
            at: FIXTURE.before(10 * 60_000),
          },
        },
      ],
    },
  };
  await page.route("**/api/nodes/inkwell-openvsx", (route) => route.fulfill({ json: detail }));
}

/** The website's path ending at its Worker, which a connector reads, with no endpoint after it. */
async function withoutEndpoint(page: Page): Promise<void> {
  const body = structuredClone(FIXTURE.topology);
  const website = body.projects[0];
  if (website === undefined) throw new Error("expected the website project");
  website.nodes = website.nodes.filter((node) => node.id !== "website-endpoint");
  website.edges = website.edges.filter((edge) => edge.to !== "website-endpoint");
  for (const node of website.nodes) {
    if (node.delivery?.line === "deploy") node.delivery.state = "passed";
  }
  body.projects = [website];
  await page.route("**/api/topology", (route) =>
    route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
  );
}

/** The fixture topology with the Ledger analytics project: GitHub into Dataform, writing to BigQuery. */
async function withDataform(page: Page): Promise<void> {
  const body = structuredClone(FIXTURE.topology);
  const googleCloud = (component: string) => ({
    provider: "google-cloud" as const,
    name: "Google Cloud",
    host: "status.cloud.google.com",
    mark: "googleCloud" as const,
    state: "operational" as const,
    components: [{ name: component, state: "operational" as const, since: null }],
    events: [],
    readAt: FIXTURE.before(2 * 60_000),
  });
  body.projects.push({
    id: "ledger",
    label: "Ledger analytics",
    repository: "example-org/ledger",
    icon: null,
    runtimeState: "unknown",
    nodes: [
      {
        id: "ledger-repo",
        kind: "repository",
        label: "ledger",
        source: null,
        reportedBy: null,
        tool: null,
        providers: [],
        state: null,
        providerStatus: [],
        delivery: { line: "ci", state: "passed", branch: "main", sha: "3fa21c9".padEnd(40, "0") },
        attached: [],
        checks: null,
      },
      {
        id: "ledger-dataform",
        kind: "delivery",
        label: "Production release",
        pipeline: "dataform",
        schedules: [],
        source: null,
        reportedBy: null,
        tool: null,
        providers: [],
        state: null,
        providerStatus: [googleCloud("Dataform")],
        delivery: null,
        attached: [
          {
            kind: "schedule",
            id: "ledger-dataform:schedule:Compile main",
            name: "Compile main",
            cron: "0 9 * * *",
            timezone: "Australia/Melbourne",
          },
          {
            kind: "schedule",
            id: "ledger-dataform:schedule:Run workflow",
            name: "Run workflow",
            cron: "0 10 * * *",
            timezone: "Australia/Melbourne",
          },
        ],
        checks: null,
      },
      {
        id: "ledger-bigquery",
        kind: "runtime",
        label: "Reporting tables",
        platform: "bigquery",
        source: null,
        reportedBy: null,
        tool: null,
        providers: [],
        state: null,
        providerStatus: [googleCloud("Google BigQuery")],
        delivery: null,
        attached: [],
        checks: null,
      },
    ],
    edges: [
      { from: "ledger-repo", to: "ledger-dataform", relationship: "deploys-through" },
      { from: "ledger-dataform", to: "ledger-bigquery", relationship: "writes-to" },
    ],
    latestChange: null,
    items: [],
  });
  await page.route("**/api/topology", (route) =>
    route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
  );
}

test.describe("Control Room", () => {
  test("greets, gives the verdict and shows incidents and the ecosystem", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");

    const status = page.getByRole("region", { name: "inkwell.example.com is down." });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "inkwell.example.com is down.",
    );
    await expect(status).toContainText(/Good (morning|afternoon|evening), Sam|Working late, Sam/);
    await expect(status).toContainText("Down 23 min, alert sent. Everything else is passing.");
    await expect(status).toContainText("2 checked · 1 failed");
    await expect(status.getByRole("list", { name: "Monitors by state" })).toContainText("Outage1");

    const open = page.getByRole("region", { name: "Open incidents" });
    const card = open.getByRole("link", { name: /inkwell\.example\.com/ });
    await expect(card).toContainText("Unexpected status");
    await expect(card).toContainText("alert sent");
    await expect(card).toContainText(/2[34]:\d\d/);
    await expect(card).toHaveAttribute("href", "/incidents/inkwell-site");
    const recoveries = page.getByRole("region", { name: "Recent recoveries" }).getByRole("link", {
      name: /example\.com/,
    });
    // The three most recent, newest first.
    await expect(recoveries).toHaveCount(3);
    await expect(recoveries.first()).toContainText("lasted 14 min");

    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map.getByRole("link", { name: "Inkwell", exact: true })).toBeVisible();
    await expect(map.getByRole("link", { name: /^www\.example\.com: Operational/ })).toBeVisible();
    await expect(page.getByText("Free-plan budget")).toHaveCount(0);
  });

  test("keeps the verdict readable beside five tiles at every width", async ({ page }) => {
    await mockApi(page, { maintenance: true });
    for (const width of [1120, 1280, 1439, 1440, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const title = page.locator(".status-title");
      await expect(page.locator(".status-tile")).toHaveCount(5);
      // Never a column narrower than the verdict's own words: it wraps by word, not by letter.
      expect((await title.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(280);
      const strip = await page.locator(".status-strip").boundingBox();
      const tiles = await page.locator(".status-tiles").boundingBox();
      expect((tiles?.x ?? 0) + (tiles?.width ?? 0)).toBeLessThanOrEqual(
        (strip?.x ?? 0) + (strip?.width ?? 0),
      );
    }
  });

  test("fits every tile's label on a phone: four in a row or two by two, five as three and two", async ({
    page,
  }) => {
    for (const maintenance of [false, true]) {
      await mockApi(page, { maintenance });
      for (const width of [320, 375, 379, 380, 390, 440, 760]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/");
        const tiles = page.locator(".status-tile");
        await expect(tiles).toHaveCount(maintenance ? 5 : 4);
        const rows = new Set<number>();
        for (const tile of await tiles.all()) {
          rows.add(Math.round((await tile.boundingBox())?.y ?? 0));
          // The whole word shows, never cut short.
          const label = await tile.locator(".status-tile-label").evaluate((element) => ({
            text: element.textContent,
            needs: element.scrollWidth,
            has: element.clientWidth,
          }));
          expect(label.needs, `${label.text} at ${String(width)} px`).toBeLessThanOrEqual(
            label.has,
          );
        }
        expect(rows.size).toBe(maintenance || width < 380 ? 2 : 1);
      }
    }
  });

  test("keeps the space between an incident's icons and their words on phones", async ({
    page,
  }) => {
    await mockApi(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const card = page.locator(".incident-card").first();
    for (const fact of [".incident-reason", ".incident-alert"]) {
      const space = await card.locator(fact).evaluate((element) => {
        const icon = element.querySelector("svg")?.getBoundingClientRect();
        const words = [...element.childNodes].find(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
        );
        if (icon === undefined || words === undefined) return null;
        const range = document.createRange();
        range.selectNodeContents(words);
        return range.getBoundingClientRect().left - icon.right;
      });
      expect(space, fact).toBeGreaterThanOrEqual(4);
    }
  });

  test("shows the last hour of cycles, with detail on hover and from the keyboard", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const strip = page.getByRole("img", { name: /Last 60 cycles: \d+ with failures/ });
    await expect(strip.locator(".cycle-cell")).toHaveCount(60);
    await expect(strip.locator(".cycle-cell.bad")).toHaveCount(2);
    const box = await strip.boundingBox();
    if (box === null) throw new Error("strip not rendered");
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await expect(page.locator(".tooltip")).toContainText("1 of 2 failed");
    await expect(page.locator(".tooltip")).toContainText("inkwell.example.com");
    await page.mouse.move(0, 0);
    await expect(page.locator(".tooltip")).toHaveCount(0);
    await strip.focus();
    await expect(page.locator(".tooltip")).toContainText("1 of 2 failed");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".tooltip")).toContainText("All 2 passed");
  });

  test("says when no alert email went out", async ({ page }) => {
    await mockApi(page, { alert: "none" });
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Open incidents" })).toContainText(
      "no alert email",
    );
  });

  test("says monitoring is paused when it is switched off", async ({ page }) => {
    await mockApi(page, { scheduler: "disabled" });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Monitoring is paused.");
  });

  test("shows each node's own delivery line, never changing its project's state", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(
      map.getByRole("link", { name: /^Repository website, GitHub, CI passing · main a91f3c0\./ }),
    ).toBeVisible();
    const build = map.getByRole("link", {
      name: /^Delivery Deploy main, Workers Builds, Failed a91f3c0 · 12 min ago\./,
    });
    await expect(build).toHaveAttribute("data-run", "failed");
    await expect(build.locator(".sha")).toHaveText("a91f3c0");
    await expect(
      map.getByRole("link", {
        name: /^Runtime website, Cloudflare Workers, Version 4e2b7d1 · 3 d\./,
      }),
    ).toBeVisible();
    // A failed deploy leaves the project's own state alone.
    await expect(map.locator(".tframe-head").first()).toContainText("All operational");
    await expect(page.getByRole("list", { name: "State legend" })).toContainText("Failed");
    // A repository nothing reads still says so.
    await expect(
      map.getByRole("link", { name: /^Repository inkwell, GitHub, Not integrated\./ }),
    ).toBeVisible();

    // Phones show failed and in-progress lines as text, and the rest as a badge on the tile.
    await page.setViewportSize({ width: 600, height: 900 });
    const ecosystem = page.getByRole("region", { name: "Map", exact: true });
    const row = ecosystem.getByRole("link", {
      name: /^Delivery Deploy main, Workers Builds, Failed a91f3c0/,
    });
    await expect(row.locator(".vf-own")).toContainText("Failed a91f3c0 · 12 min ago");
    await expect(row.locator('.vf-badge[data-tone="failed"]')).toHaveCount(1);
    const repo = ecosystem.getByRole("link", { name: /^Repository website, GitHub, CI passing/ });
    await expect(repo.locator(".vf-own")).toHaveCount(0);
    await expect(repo.locator('.vf-badge[data-tone="operational"]')).toHaveCount(1);
  });

  test("says when projects were last checked once monitoring has stalled", async ({ page }) => {
    await mockApi(page, { scheduler: "stale" });
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map.getByText(/^Not checked since /)).toHaveCount(2);
    await expect(map.getByText("All operational")).toHaveCount(0);
  });

  test("labels every state with text, not colour alone", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map.locator('.tn-endpoint[data-tone="outage"]')).toContainText("Outage");
    await expect(map.locator('.tn-endpoint[data-tone="operational"]')).toContainText("Operational");
    await page.setViewportSize({ width: 600, height: 900 });
    const ecosystem = page.getByRole("region", { name: "Map", exact: true });
    await expect(ecosystem.locator('.vf-endpoint[data-tone="outage"]')).toContainText("Outage");
    await expect(ecosystem.locator('.vf-endpoint[data-tone="operational"]')).toContainText(
      "Operational",
    );
  });
});

test.describe("provider status", () => {
  test("gives each provider a tile above the map, closed until opened", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const providers = page.getByRole("region", { name: "Providers" });
    const cloudflare = providers.getByRole("button", { name: /^Cloudflare/ });
    await expect(cloudflare).toHaveAttribute("aria-expanded", "false");
    await expect(cloudflare).toContainText("Degraded");
    await expect(cloudflare).toContainText("2 nodes");
    // Providers with something to report come first.
    await expect(providers.locator(".pv-head").first()).toContainText("Cloudflare");
    await cloudflare.click();
    await expect(cloudflare).toHaveAttribute("aria-expanded", "true");
    await expect(providers).toContainText("Increased error rates for Workers in some locations");
    await expect(providers).toContainText(/Minor · Identified · since .* · on 1 of your nodes/);
    await expect(
      providers.getByRole("link", { name: "www.cloudflarestatus.com (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://www.cloudflarestatus.com/incidents/example");

    const github = providers.getByRole("button", { name: /^GitHub/ });
    await expect(github).toHaveAttribute("aria-expanded", "false");
    await expect(github).toContainText("Operational");
    await github.click();
    await expect(github).toHaveAttribute("aria-expanded", "true");
    await expect(providers.getByRole("listitem").filter({ hasText: "Webhooks" })).toContainText(
      "Operational",
    );
  });

  test("shows a provider's nodes on the map, never opening a single node", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const providers = page.getByRole("region", { name: "Providers" });
    await expect(providers.getByRole("link", { name: /Details/ })).toHaveCount(0);
    await providers.getByRole("button", { name: /^Cloudflare/ }).click();
    await providers.getByRole("button", { name: "Show on map" }).click();
    await expect(page).not.toHaveURL(/node=/);
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(
      map.locator(".react-flow__node.highlighted").getByRole("link", { name: /^Runtime website/ }),
    ).toBeVisible();
    await expect(map.locator(".react-flow__node.highlighted")).toHaveCount(1);
    // The project without Cloudflare nodes leaves the map.
    await expect(map.getByText("inkwell.example.com")).toHaveCount(0);
    const chip = page.getByRole("button", { name: "Stop showing only nodes on Cloudflare" });
    await expect(chip).toContainText("On Cloudflare");
    await chip.click();
    await expect(map.locator(".react-flow__node.dimmed")).toHaveCount(0);
    await expect(providers.getByRole("button", { name: "Show on map" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("keeps a node's own status and adds a chip for its provider, never changing the project", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const worker = map.getByRole("link", { name: /^Runtime website, Cloudflare Workers/ });
    await expect(worker).toHaveAccessibleName(
      /Version 4e2b7d1 · 3 d\. Cloudflare reports Workers degraded\. Increased error rates for Workers in some locations\. Since .*\. Open its details\./,
    );
    await expect(worker.locator(".pchip")).toHaveCount(1);
    await expect(worker).toContainText("Version 4e2b7d1 · 3 d");
    // Operational providers show no chip, and the project still reads from its own monitors.
    await expect(
      map.getByRole("link", { name: /^Repository website/ }).locator(".pchip"),
    ).toHaveCount(0);
    await expect(map.getByText("All operational")).toHaveCount(1);
  });

  test("opens a node's details from the map and closes them with Escape", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("link", { name: /^Runtime website, Cloudflare Workers/ }).click();
    await expect(page).toHaveURL(/\?node=website-worker$/);
    const details = page.getByRole("dialog", { name: "website" });
    await expect(details).toContainText("This node");
    await expect(details).toContainText("Version 4e2b7d1 · 3 d");
    await expect(
      details.getByRole("heading", { name: "Cloudflare reports Workers degraded" }),
    ).toBeVisible();
    await expect(details).toContainText("Identified · since");
    await expect(details).toContainText(
      "“We have identified the cause and are rolling out a fix.”",
    );
    await expect(
      details.getByRole("link", { name: "Open on www.cloudflarestatus.com (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://www.cloudflarestatus.com/incidents/example");
    const runsOn = details.getByRole("region", { name: "What it runs on" });
    await expect(runsOn.getByRole("listitem")).toHaveCount(4);
    await expect(runsOn.getByRole("listitem").first()).toContainText("Workers, CloudflareDegraded");
    const centres = details.getByRole("region", { name: "Data centres" });
    await expect(centres.getByRole("listitem").first()).toContainText("Sydney, Australia - (SYD)");
    await expect(centres.getByRole("listitem").first()).toContainText(
      "SYD (Sydney) on 2026-11-28 · In progress · until",
    );
    await expect(details).toContainText("From www.cloudflarestatus.com, read 2 min ago");
    await expect(details.getByRole("button", { name: "Close" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
  });

  test("shows a failed deploy's details: what still serves, overlapping events, recent deploys", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/?node=website-build");
    const panel = page.getByRole("dialog", { name: "Deploy main" });
    const own = panel.getByRole("region", { name: "This node" });
    await expect(own).toContainText("Failed a91f3c0 · 12 min ago");
    await expect(own).toContainText("Add the consent region header");
    await expect(own).toContainText("Build9f1e2a3b on main · 1 min");
    await expect(own).toContainText("website is still on 4e2b7d1, deployed 3 d ago.");
    await expect(
      own.getByRole("link", { name: "Open build on Cloudflare (opens in a new tab)" }),
    ).toHaveAttribute("href", /\/builds\/9f1e2a3b$/);
    await expect(
      own.getByRole("link", { name: "View commit (opens in a new tab)" }),
    ).toHaveAttribute("href", /\/commit\/a91f3c0/);
    const same = panel.getByRole("region", { name: "Happening at the same time" });
    await expect(same).toContainText("GitHub · Webhooks");
    await expect(same).toContainText("Delayed webhook deliveries");
    await expect(same).toContainText(/Minor · since .* · Began 6 min before this run started/);
    await expect(
      panel.getByRole("region", { name: "Recent deploys" }).getByRole("listitem"),
    ).toHaveCount(2);
    await expect(panel).toContainText("From GitHub · webhook 12 min ago · checked 4 min ago");
  });

  test("shows where a GitHub Actions deploy failed: the step, the steps bar and the error lines", async ({
    page,
  }) => {
    await mockApi(page);
    // The fixture's delivery becomes a GitHub Actions one named for its workflow, as relay's
    // Deploy is: only GitHub Actions deploys have steps and error lines.
    const body = structuredClone(FIXTURE.topology);
    for (const node of body.projects.flatMap((project) => project.nodes)) {
      if (node.id === "website-build" && node.kind === "delivery") {
        node.pipeline = "github-actions";
        node.label = "Deploy";
      }
    }
    await page.route("**/api/topology", (route) =>
      route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
    );
    const step = (name: string, state: string) => ({ name, state });
    const sha = "a91f3c0".padEnd(40, "4");
    const ago = FIXTURE.before;
    // Registered after the mock, so it answers first.
    await page.route("**/api/nodes/website-build", (route) =>
      route.fulfill({
        json: {
          node: "website-build",
          connector: {
            name: "GitHub",
            lastReadAt: null,
            lastWebhookAt: null,
            fresh: true,
            reported: false,
          },
          delivery: {
            runs: [
              {
                id: "actions:182:1",
                node: "website-build",
                kind: "deploy",
                name: "Deploy",
                number: 182,
                state: "failed",
                branch: "main",
                startedAt: ago(15 * 60_000),
                endedAt: ago(12 * 60_000 + 48_000),
                sha,
                steps: [
                  step("Check out repository", "passed"),
                  step("Set up Node.js", "passed"),
                  step("Install dependencies", "passed"),
                  step("Run tests", "passed"),
                  step("Validate Worker build", "passed"),
                  step("Deploy Worker", "failed"),
                  step("Verify production deployment", "skipped"),
                  step("Smoke test", "skipped"),
                ],
                failedStep: "Deploy Worker",
                errors: ["Error: The operation was canceled."],
                url: "https://github.com/example-org/website/actions/runs/182",
                version: null,
                reference: { kind: "run", id: "#182" },
                message: "Add the consent region header",
                commitUrl: `https://github.com/example-org/website/commit/${sha}`,
              },
            ],
            runtime: { id: "website-worker", label: "website" },
            serving: { sha: "4e2b7d1".padEnd(40, "5"), at: ago(84 * 3_600_000) },
            events: [],
          },
          repository: null,
          runtime: null,
          listing: null,
        },
      }),
    );
    await page.goto("/?node=website-build");
    const panel = page.getByRole("dialog", { name: "Deploy" });
    await expect(panel).toContainText("Delivery · GitHub Actions");
    const own = panel.getByRole("region", { name: "This node" });
    await expect(own).toContainText("Run#182 on main · 2 min 12 s");
    await expect(own).toContainText("Failed atDeploy Worker");
    await expect(
      own.getByRole("img", { name: "Steps: 5 passed, Deploy Worker failed, 2 skipped" }),
    ).toBeVisible();
    await expect(own.locator(".nd-log")).toHaveText("Error: The operation was canceled.");
    await expect(own).toContainText("website is still on 4e2b7d1, deployed 3 d ago.");
    await expect(
      own.getByRole("link", { name: "Open run on GitHub (opens in a new tab)" }),
    ).toBeVisible();
  });

  test("hides a deploy's steps while it runs, since they're read only as it starts and ends", async ({
    page,
  }) => {
    await mockApi(page);
    const started = FIXTURE.before(20_000);
    await page.route("**/api/nodes/website-build", (route) =>
      route.fulfill({
        json: {
          node: "website-build",
          connector: {
            name: "GitHub",
            lastReadAt: null,
            lastWebhookAt: null,
            fresh: true,
            reported: false,
          },
          delivery: {
            runs: [
              {
                id: "actions:183:1",
                node: "website-build",
                kind: "deploy",
                name: "Deploy",
                number: 183,
                state: "running",
                branch: "main",
                startedAt: started,
                endedAt: null,
                sha: "a91f3c0".padEnd(40, "4"),
                steps: [
                  { name: "Check out repository", state: "passed" },
                  { name: "Run tests", state: "queued" },
                ],
                failedStep: null,
                errors: [],
                url: "https://github.com/example-org/website/actions/runs/183",
                version: null,
                reference: { kind: "run", id: "#183" },
                message: null,
                commitUrl: null,
              },
            ],
            runtime: { id: "website-worker", label: "website" },
            serving: null,
            events: [],
          },
          repository: null,
          runtime: null,
          listing: null,
        },
      }),
    );
    await page.goto("/?node=website-build");
    const own = page.getByRole("dialog").getByRole("region", { name: "This node" });
    await expect(own).toContainText(/Deploying a91f3c0 · \d+ s/);
    await expect(own).toContainText("Deploys towebsite");
    await expect(own.getByRole("img", { name: /^Steps:/ })).toHaveCount(0);
  });

  test("shows where CI failed on the default branch, with its error lines", async ({ page }) => {
    await mockApi(page);
    const sha = "a91f3c0".padEnd(40, "4");
    const body = structuredClone(FIXTURE.topology);
    for (const node of body.projects.flatMap((project) => project.nodes)) {
      if (node.id === "website-repo") {
        node.delivery = { line: "ci", state: "failed", branch: "main", sha };
      }
    }
    await page.route("**/api/topology", (route) =>
      route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
    );
    const run = (name: string, state: string, extra: Record<string, unknown> = {}) => ({
      id: `actions:${name}:1`,
      node: "website-repo",
      kind: "ci",
      name,
      number: 259,
      state,
      branch: "main",
      startedAt: FIXTURE.before(14 * 60_000),
      endedAt: FIXTURE.before(4 * 60_000),
      sha,
      steps: [],
      failedStep: null,
      errors: [],
      url: `https://github.com/example-org/website/actions/runs/${name}`,
      version: null,
      reference: { kind: "run", id: "#259" },
      message: null,
      commitUrl: null,
      ...extra,
    });
    await page.route("**/api/nodes/website-repo", (route) =>
      route.fulfill({
        json: {
          node: "website-repo",
          connector: {
            name: "GitHub",
            lastReadAt: null,
            lastWebhookAt: null,
            fresh: true,
            reported: false,
          },
          delivery: null,
          repository: {
            branch: "main",
            head: {
              sha,
              message: "Add the consent region header",
              committedAt: FIXTURE.before(15 * 60_000),
              url: `https://github.com/example-org/website/commit/${sha}`,
            },
            ci: [
              run("CI Orchestrator", "failed", {
                failedStep: "test / unit · Run tests",
                errors: ["1 test failed: header.test.ts"],
              }),
              run("Docs", "passed"),
            ],
            checks: [],
            lastFinished: null,
            pullRequests: [],
            scheduled: [],
          },
          runtime: null,
          listing: null,
        },
      }),
    );
    await page.goto("/?node=website-repo");
    const own = page.getByRole("dialog").getByRole("region", { name: "This node" });
    await expect(own).toContainText("CI failing · main a91f3c0");
    await expect(own).toContainText("Failed atCI Orchestrator · test / unit · Run tests");
    await expect(own.locator(".nd-log")).toHaveText("1 test failed: header.test.ts");
    await expect(
      own.getByRole("link", { name: "Open run on GitHub (opens in a new tab)" }),
    ).toHaveAttribute("href", /CI%20Orchestrator|CI Orchestrator/);
  });

  test("adds a failed deploy and the latest change to its project's header, leaving its state", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const head = map.locator(".tframe-head").first();
    await expect(head).toContainText("All operational");
    await expect(
      head.getByRole("link", { name: "Deploy main failed · 12 min ago" }),
    ).toHaveAttribute("href", "/?node=website-build");
    const latest = head.getByRole("link", {
      name: /^Latest commit a91f3c0: CI passed, Deploy failed, Version skipped, First check skipped\./,
    });
    await expect(latest).toContainText("15 min");
    await latest.click();

    const panel = page.getByRole("dialog", { name: "a91f3c0" });
    await expect(panel).toContainText("Commit · Example website");
    await expect(panel).toContainText("Live on 0 of 1 runtime");
    await expect(panel).toContainText("Example Author · main");
    const stages = panel.getByRole("list", { name: "Stages" });
    await expect(stages).toContainText("DeployFailed");
    await expect(stages).toContainText("VersionNo new version");
    await expect(panel.getByRole("region", { name: "Deploy main" })).toContainText(
      "Build 9f1e2a3bFailed · 1 min",
    );
    await expect(panel.getByRole("region", { name: "website" }).first()).toContainText(
      "CIPassed · 2 min",
    );
    // The nodes the change reached light up; the runtime got no new version, so it fades back
    // with the rest of its project, and the heartbeats beneath it with it.
    await expect(map.locator(".react-flow__node.highlighted")).toHaveCount(2);
    await expect(map.locator(".react-flow__node.dimmed")).toHaveCount(4);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(map.locator(".react-flow__node.dimmed")).toHaveCount(0);
  });

  test("says CI didn't run on main, not that it was skipped, where CI runs only on pull requests", async ({
    page,
  }) => {
    await mockApi(page, { ciNotRun: true });
    await page.goto("/projects/website");
    await page.getByRole("link", { name: /^Latest commit a91f3c0/ }).click();
    const panel = page.getByRole("dialog", { name: "a91f3c0" });
    await expect(panel.getByRole("list", { name: "Stages" })).toContainText("CINot run on main");
    const repository = panel.getByRole("region", { name: "website" }).first();
    await expect(repository).toContainText("CINot run on main");
    await expect(panel).not.toContainText("CISkipped");
  });

  test("shows a project's header items on phones, and links a panel to its change", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page);
    await page.goto("/?node=website-build");
    const part = page.getByRole("dialog").getByRole("region", { name: /^Commit [0-9a-f]{7}/ });
    await expect(part.getByRole("link")).toHaveAttribute("href", /commit=website%3Aa91f3c0/);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    const ecosystem = page.getByRole("region", { name: "Map", exact: true });
    await expect(ecosystem.locator(".vf-extras").first()).toContainText(
      "Deploy main failed · 12 min ago",
    );
    await expect(ecosystem.locator(".vf-extras").first()).toContainText("Latest commit");
  });

  test("shows a repository's CI and its open pull requests with their previews", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/?node=website-repo");
    const panel = page.getByRole("dialog", { name: "website" });
    const own = panel.getByRole("region", { name: "This node" });
    await expect(own).toContainText("CI passing · main a91f3c0");
    await expect(own.getByRole("listitem").first()).toContainText("CIPassed · 2 min");
    const pulls = panel.getByRole("region", { name: "Open pull requests" });
    await expect(pulls).toContainText("feat: reading time on posts #125");
    await expect(pulls).toContainText("Draft");
    await expect(pulls).toContainText("example-author · feat/reading-time · opened 2 h ago");
    await expect(pulls).toContainText("CI passing · b81c4e0");
    await expect(
      pulls.getByRole("list", { name: "Previews of #125" }).getByRole("link"),
    ).toHaveAttribute("href", "https://feat-reading-time-website.example.workers.dev/");
  });

  test("shows what a runtime serves from Cloudflare, who deployed it, and its bindings", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/?node=website-worker");
    const panel = page.getByRole("dialog", { name: "website" });
    const own = panel.getByRole("region", { name: "This node" });
    await expect(own).toContainText("Version 4e2b7d1 · 3 d");
    await expect(own).toContainText("ServingVersion 90c180ed · 100% of traffic · 4e2b7d1");
    await expect(own).toContainText("Deployed byRebuilt by Deploy main · wrangler · 8 h ago");
    const deployments = panel.getByRole("region", { name: "Deployments" }).getByRole("listitem");
    await expect(deployments).toHaveCount(3);
    await expect(deployments.nth(1)).toContainText("Build 0d23d85b · Deploy main · wrangler");
    await expect(deployments.nth(2)).toContainText("c07a9150");
    await expect(deployments.nth(2)).toContainText("Rollback · dashboard");
    const resources = panel.getByRole("region", { name: "Bindings and schedules" });
    await expect(resources).toContainText("D1 · bound as SESSIONS_DB");
    await expect(resources).toContainText("Cron Triggers · 17 1,14 * * *");
    await expect(panel).toContainText("From Cloudflare · checked 3 min ago");
  });

  test("starts each line on its node's right edge and ends it on the next node's left", async ({
    page,
  }) => {
    await mockApi(page);
    await withAttachments(page);
    for (const path of ["/", "/projects/website"]) {
      await page.goto(path);
      await expect(page.locator(".react-flow__edge").first()).toBeAttached();
      // Every handle sits on its node's edge, whatever else the page's styles say about the
      // classes React Flow gives it ("source" and "target").
      const misplaced = await page.evaluate(() =>
        [...document.querySelectorAll(".react-flow__node")].flatMap((node) => {
          const box = node.getBoundingClientRect();
          return [...node.querySelectorAll(".react-flow__handle")].flatMap((handle) => {
            const at = handle.getBoundingClientRect();
            const x = at.x + at.width / 2;
            const edge = handle.classList.contains("source") ? box.right : box.left;
            return Math.abs(x - edge) > 2 ? [node.getAttribute("data-id")] : [];
          });
        }),
      );
      expect(misplaced, path).toEqual([]);
    }
  });

  test("hangs bindings, cron triggers and scheduled workflows beneath their nodes", async ({
    page,
  }) => {
    await mockApi(page);
    await withAttachments(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const binding = map.getByRole("link", {
      name: /^D1 binding SESSIONS_DB on website, Not monitored\. Cloudflare/,
    });
    await expect(binding).toHaveAttribute("href", "/?node=website-worker");
    await expect(binding.locator(".pchip")).toHaveCount(1);
    await expect(
      map.getByRole("link", { name: /^Cron Trigger 17 1,14 \* \* \* on website, Not monitored\./ }),
    ).toHaveAttribute("href", "/?node=website-worker");
    const workflow = map.getByRole("link", {
      name: /^Scheduled · GitHub Actions Weekly link check on website, Failed · 3 h ago\./,
    });
    await expect(workflow).toHaveAttribute("href", "/?node=website-repo");
    await expect(workflow).toHaveAttribute("data-run", "failed");
    // Each stack sits beneath its parent, inside the frame, clear of the next row.
    const worker = await map.locator('.react-flow__node[data-id="website-worker"]').boundingBox();
    const first = await binding.boundingBox();
    expect(first?.y ?? 0).toBeGreaterThan((worker?.y ?? 0) + (worker?.height ?? 0));
    expect(first?.x ?? 0).toBeGreaterThan(worker?.x ?? 0);
    // The failure joins the header without changing the project's state.
    const head = map.locator(".tframe-head").first();
    await expect(head).toContainText("All operational");
    await expect(head).toContainText("Weekly link check failed · 3 h ago");
    await workflow.click();
    const scheduled = page.getByRole("dialog").getByRole("region", { name: "Scheduled workflows" });
    await expect(scheduled.locator(".nd-run-meta").first()).toHaveText("Failed · 2 min · 3 h ago");
    await expect(
      scheduled
        .locator(".nd-sched")
        .filter({ hasText: "Dependency audit" })
        .locator(".nd-run-meta"),
    ).toHaveText("Passed · 2 min · by hand · 2 d ago");
    await expect(
      scheduled.getByRole("link", { name: "Weekly link check (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://github.com/example-org/website/actions/runs/88");
  });

  test("marks a scheduled workflow missed once its run is well overdue, beside an unchanged state", async ({
    page,
  }) => {
    await mockApi(page);
    await withAttachments(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const missed = map.getByRole("link", {
      name: /^Scheduled · GitHub Actions Weekly spec check on website, Missed · due 6 d ago\./,
    });
    await expect(missed).toHaveAttribute("data-run", "attention");
    const head = map.locator(".tframe-head").first();
    await expect(head).toContainText("All operational");
    await expect(head).toContainText("Weekly spec check missed · due 6 d ago");
    await missed.click();
    const scheduled = page.getByRole("dialog").getByRole("region", { name: "Scheduled workflows" });
    const row = scheduled.locator(".nd-sched").filter({ hasText: "Weekly spec check" });
    await expect(row).toHaveAttribute("data-tone", "attention");
    await expect(row.locator(".nd-run-meta")).toHaveText(
      "Missed · due 6 d ago · passed by hand 24 h ago",
    );
    // It last ran on its schedule 13 days ago, whatever was run by hand since.
    await expect(row).toContainText("Every 7 d, from its last 5 runs · last ran 13 d ago");
    // Its recent runs, then the one that's due and hasn't come.
    const strip = row.getByRole("list", { name: "Weekly spec check: recent runs" });
    await expect(strip.getByRole("listitem")).toHaveCount(6);
    await expect(strip.getByRole("listitem").last()).toHaveAttribute("data-tone", "due");
    await expect(strip.getByRole("listitem").last()).toContainText("due and not run");
  });

  test("lists attached items under their node on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await withAttachments(page);
    await page.goto("/");
    const runtime = page.getByRole("link", {
      name: /^Runtime website, Cloudflare Workers, .* D1 binding SESSIONS_DB, Not monitored\. Cron Trigger 17 1,14 \* \* \*, Not monitored\. Open its details\.$/,
    });
    await expect(runtime.locator(".vf-att")).toHaveCount(2);
    await expect(runtime.locator(".vf-att").first()).toContainText("SESSIONS_DBD1 binding");
    const repository = page.getByRole("link", { name: /^Repository website, GitHub/ });
    await expect(repository.locator(".vf-att")).toHaveText([
      "Weekly link checkFailed · 3 h ago",
      "Weekly spec checkMissed · due 6 d ago",
    ]);
  });

  test("shows a project's listings beside what people reach, one behind its release", async ({
    page,
  }) => {
    await mockApi(page);
    await withListings(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const behind = map.getByRole("link", {
      name: /^Listing atlas\/inkwell, Open VSX, 1\.1\.7 live · release is v1\.1\.8\./,
    });
    await expect(behind).toHaveAttribute("href", "/?node=inkwell-openvsx");
    await expect(behind).toHaveAttribute("data-run", "attention");
    await expect(
      map.getByRole("link", {
        name: /^Listing atlas\.inkwell, VS Code Marketplace, 1\.1\.8 live · matches release\./,
      }),
    ).toBeVisible();
    // Listings line up in the last column, with the endpoints.
    const endpoint = await map
      .locator('.react-flow__node[data-id="inkwell-endpoint"]')
      .boundingBox();
    const listing = await map.locator('.react-flow__node[data-id="inkwell-openvsx"]').boundingBox();
    expect(listing?.x).toBe(endpoint?.x);
    const head = map.locator(".tframe-head").nth(1);
    await expect(head.getByRole("link", { name: "Open VSX behind v1.1.8" })).toHaveAttribute(
      "data-tone",
      "attention",
    );

    await behind.click();
    const panel = page.getByRole("dialog", { name: "atlas/inkwell" });
    const own = panel.getByRole("region", { name: "This node" });
    await expect(own).toContainText("1.1.7 live · release is v1.1.8");
    await expect(own).toContainText("Stopped atRelease #32 · publish to Open VSX · Publish");
    await expect(own.locator(".nd-log")).toHaveText(
      "Error: The Personal Access Token is no longer valid",
    );
    await expect(
      own.getByRole("link", { name: "Open release v1.1.8 (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://github.com/example-org/inkwell/releases/tag/v1.1.8");
    const releases = panel.getByRole("region", { name: "Recent releases" });
    await expect(releases.getByRole("listitem").first()).toContainText("v1.1.8 Not published here");
    await expect(panel.getByRole("region", { name: "Also published" })).toContainText(
      "VS Code Marketplace1.1.8 live · matches release",
    );
    await expect(panel).toContainText(/From Listings · checked \d+ min ago/);
  });

  test("says a release isn't listed yet, not publishing, once its run has ended", async ({
    page,
  }) => {
    await mockApi(page);
    await withListings(page, { openVsx: "pending" });
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const pending = map.getByRole("link", {
      name: /^Listing atlas\/inkwell, Open VSX, 1\.1\.7 live · v1\.1\.8 not listed yet\./,
    });
    await expect(pending).toHaveAttribute("data-run", "none");
    await expect(map.getByRole("link", { name: "Open VSX behind v1.1.8" })).toHaveCount(0);
    await pending.click();
    const panel = page.getByRole("dialog", { name: "atlas/inkwell" });
    await expect(
      panel.getByRole("region", { name: "Recent releases" }).getByRole("listitem").first(),
    ).toContainText("v1.1.8 Not listed here yet");
  });

  test("shows an npm package as a listing, with npm's mark", async ({ page }) => {
    await mockApi(page);
    await withListings(page, { npm: true });
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const npm = map.getByRole("link", {
      name: /^Listing @atlas\/inkwell-cli, npm, 1\.1\.8 live · matches release\./,
    });
    await expect(npm).toHaveAttribute("href", "/?node=inkwell-npm");
    await expect(
      map.locator('.react-flow__node[data-id="inkwell-npm"] svg path').first(),
    ).toHaveAttribute("d", /^M1\.763 0C/);
  });

  test("adds a Release stage to the latest change, and each listing's part to its panel", async ({
    page,
  }) => {
    await mockApi(page);
    await withListings(page);
    await page.goto("/");
    const head = page
      .getByRole("group", { name: "Map", exact: true })
      .locator(".tframe-head")
      .nth(1);
    const latest = head.getByRole("link", {
      name: /^Latest commit 4d7e2b9: CI passed, Release failed\./,
    });
    await latest.click();
    const panel = page.getByRole("dialog", { name: "4d7e2b9" });
    await expect(panel.getByRole("list", { name: "Stages" })).toContainText("ReleaseFailed");
    await expect(panel.locator(".ch-live")).toHaveText("On 1 of 2 listings");
    await expect(panel.getByRole("region", { name: "atlas.inkwell" })).toContainText("1.1.8Live");
    await expect(panel.getByRole("region", { name: "atlas/inkwell" })).toContainText(
      "1.1.8Not published · still 1.1.7",
    );
  });

  test("draws a Dataform path from the topology, with its schedules, read by nothing yet", async ({
    page,
  }) => {
    await mockApi(page);
    await withDataform(page);
    await page.route("**/api/nodes/ledger-dataform", (route) =>
      route.fulfill({
        json: {
          node: "ledger-dataform",
          connector: null,
          delivery: null,
          repository: null,
          runtime: null,
          listing: null,
        } satisfies NodeDetailResponse,
      }),
    );
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const dataform = map.getByRole("link", {
      name: /^Delivery Production release, Dataform, Not integrated\./,
    });
    await expect(dataform).toBeVisible();
    // Google Cloud reports nothing on Dataform, so no chip; it's still listed in the panel.
    await expect(dataform.locator(".pchip")).toHaveCount(0);
    await expect(
      map.getByRole("link", { name: /^Runtime Reporting tables, BigQuery, Not monitored\./ }),
    ).toBeVisible();
    await expect(
      map.getByRole("link", {
        name: /^Daily 09:00 · Melbourne Compile main on Production release, Not monitored\./,
      }),
    ).toHaveAttribute("href", "/?node=ledger-dataform");
    const head = map.locator(".tframe-head").last();
    await expect(head).toContainText("Ledger analytics");

    await dataform.click();
    const panel = page.getByRole("dialog", { name: "Production release" });
    await expect(panel.getByRole("region", { name: "Schedules" })).toContainText(
      "Compile mainDaily 09:00 · Melbourne",
    );
    await expect(panel.getByRole("region", { name: "What it runs on" })).toContainText("Dataform");
  });

  test("shows a stack a reporter writes by its tools, with its panel from the reporter", async ({
    page,
  }) => {
    await mockApi(page);
    const body = structuredClone(FIXTURE.topology);
    const sha = "3f9a1c7d2e8b4a6f0c5d1e9b7a3f2c8d6e4b0a1f";
    const reported = {
      providers: [],
      reportedBy: "gitlab-ci",
      state: null,
      providerStatus: [],
      attached: [],
      checks: null,
    };
    body.projects.push({
      id: "stock-api",
      label: "Stock API",
      repository: "example-org/stock-api",
      icon: null,
      runtimeState: "unknown",
      nodes: [
        {
          ...reported,
          id: "stock-api-repo",
          kind: "repository",
          label: "stock-api",
          source: null,
          tool: { name: "GitLab", mark: "gitlab" },
          delivery: { line: "ci", state: "passed", branch: "main", sha },
        },
        {
          ...reported,
          id: "stock-api-deploy",
          kind: "delivery",
          label: "Deploy",
          pipeline: "other",
          schedules: [],
          source: null,
          tool: { name: "GitLab CI", mark: "gitlab" },
          delivery: { line: "deploy", state: "passed", sha, at: FIXTURE.before(18 * 60_000) },
        },
        {
          ...reported,
          id: "stock-api-runtime",
          kind: "runtime",
          label: "stock-api",
          platform: "other",
          source: null,
          tool: { name: "Fly.io", mark: "fly" },
          delivery: {
            line: "version",
            sha: null,
            version: "v1.4.2",
            at: FIXTURE.before(16 * 60_000),
          },
        },
      ],
      edges: [
        { from: "stock-api-repo", to: "stock-api-deploy", relationship: "deploys-through" },
        { from: "stock-api-deploy", to: "stock-api-runtime", relationship: "deploys" },
      ],
      latestChange: null,
      items: [],
    });
    await page.route("**/api/topology", (route) =>
      route.fulfill({ json: { ...body, monitoring: { fresh: true, lastCheckedAt: null } } }),
    );
    await page.route("**/api/nodes/stock-api-runtime", (route) =>
      route.fulfill({
        json: {
          node: "stock-api-runtime",
          connector: {
            name: "GitLab CI",
            lastReadAt: FIXTURE.before(16 * 60_000),
            lastWebhookAt: null,
            fresh: true,
            reported: true,
          },
          delivery: null,
          repository: null,
          runtime: {
            deployments: [
              {
                id: "gitlab-ci:release-42",
                createdAt: FIXTURE.before(16 * 60_000),
                source: null,
                triggeredBy: null,
                versions: [
                  {
                    version: "v1.4.2",
                    percent: 100,
                    origin: "reported",
                    sha: null,
                    message: null,
                    commitUrl: null,
                    reference: null,
                    delivery: { id: "stock-api-deploy", label: "Deploy" },
                  },
                ],
              },
            ],
            resources: [],
          },
          listing: null,
        } satisfies NodeDetailResponse,
      }),
    );
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(
      map.getByRole("link", { name: /^Repository stock-api, GitLab · reported, CI passing/ }),
    ).toBeVisible();
    const deploy = map.getByRole("link", { name: /^Delivery Deploy, GitLab CI · reported,/ });
    await expect(deploy.locator(".tn-platform")).toHaveText("GitLab CI · reported");
    const runtime = map.getByRole("link", { name: /^Runtime stock-api, Fly\.io · reported,/ });
    await expect(runtime).toContainText("Version v1.4.2");

    await runtime.click();
    const panel = page.getByRole("dialog", { name: "stock-api" });
    await expect(panel).toContainText("Runtime · Fly.io · reported");
    await expect(panel).toContainText("Deploy · reported");
    await expect(panel.locator(".nd-foot")).toContainText("Reported by GitLab CI · last report");
  });

  test("forks a Release into its listings on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 1400 });
    await mockApi(page);
    await withListings(page);
    await page.goto("/");
    const behind = page.getByRole("link", { name: /^Listing atlas\/inkwell, Open VSX/ });
    await expect(behind.locator(".vf-own")).toHaveText("1.1.7 live · release is v1.1.8");
    await expect(behind.locator(".vf-badge")).toHaveAttribute("data-tone", "attention");
  });

  test("shows data centres only for runtimes", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("link", { name: /^Delivery Deploy main/ }).click();
    const delivery = page.getByRole("dialog", { name: "Deploy main" });
    await expect(
      delivery.getByRole("region", { name: "What it runs on" }).getByRole("listitem"),
    ).toHaveCount(3);
    await expect(delivery.getByRole("region", { name: "Data centres" })).toHaveCount(0);
    await expect(delivery.locator(".nd-report")).toHaveCount(0);
  });

  test("shows chips and the details as a sheet on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page);
    await page.goto("/");
    const ecosystem = page.getByRole("region", { name: "Map", exact: true });
    const worker = ecosystem.getByRole("link", { name: /^Runtime website/ });
    await expect(worker.locator(".pchip")).toHaveCount(1);
    await expect(worker).toContainText("Version 4e2b7d1 · 3 d");
    await worker.click();
    const sheet = page.getByRole("dialog", { name: "website" });
    await expect(sheet).toBeVisible();
    // It rises from the bottom edge of the screen.
    await expect
      .poll(async () => {
        const box = await sheet.boundingBox();
        return Math.round((box?.y ?? 0) + (box?.height ?? 0));
      })
      .toBe(844);
  });
});

test.describe("heartbeats", () => {
  test("hangs a heartbeat on its cron trigger and opens its panel", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const nightly = map.getByRole("link", {
      name: /^Heartbeat Nightly export, 17 3 \* \* \*, on website: Reported .+ · 1\.4 s\. Open its details\.$/,
    });
    await expect(nightly).toHaveAttribute("href", "/?heartbeat=nightly-export");
    await expect(nightly).toHaveAttribute("data-heartbeat", "ran");
    // One that hasn't reported yet is an outline, with its schedule in words.
    const waiting = map.getByRole("link", { name: /^Heartbeat Cache warm, Every 6 h, on website/ });
    await expect(waiting).toContainText("Not reported yet");
    await expect(waiting.locator(".heart")).toHaveAttribute("data-heart", "waiting");
    // Running, they never change the project's state.
    await expect(map.locator(".tframe-head").first()).toContainText("All operational");

    await nightly.click();
    const panel = page.getByRole("dialog", { name: "Nightly export" });
    await expect(panel).toContainText("Heartbeat · website");
    await expect(panel).toContainText("Daily 03:17 · UTC");
    await expect(panel).toContainText("15 min after it’s due");
    await expect(panel.getByRole("region", { name: "History" })).toBeVisible();
    await expect(panel).toContainText("14 of 14 reported · 13 on time · usually 1.4 s");
    await expect(panel).toContainText("ci-boxCI box");
    await expect(panel.locator(".hb-incident")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("shows a missed heartbeat beside an outage, never as one", async ({ page }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/");
    const status = page.getByRole("region", { name: "inkwell.example.com is down." });
    await expect(status).toContainText("Down 23 min, alert sent. Nightly export didn’t report.");

    const card = page
      .getByRole("region", { name: "Open incidents" })
      .getByRole("link", { name: /Nightly export/ });
    await expect(card).toContainText(/Missed \d/);
    await expect(card).toContainText("alert sent");
    await expect(card.locator(".hb-tile .heart")).toHaveAttribute("data-heart", "missed");
    await expect(card).toHaveAttribute("href", "/incidents/nightly-export-incident");

    const map = page.getByRole("group", { name: "Map", exact: true });
    const head = map.locator(".tframe-head").first();
    await expect(head).toContainText("Needs attention");
    const item = head.getByRole("link", { name: "Nightly export missed · due 6 h ago" });
    await expect(item).toHaveAttribute("href", "/?heartbeat=nightly-export");
    await item.click();
    const panel = page.getByRole("dialog", { name: "Nightly export" });
    await expect(panel).toContainText(/Missed .+ · nothing reported in 15 min/);
    await expect(panel.getByRole("link", { name: /Incident open · alert sent/ })).toHaveAttribute(
      "href",
      "/incidents/nightly-export-incident",
    );
  });

  test("opens a heartbeat's panel over its project's page", async ({ page }) => {
    await mockApi(page);
    await page.goto("/projects/website");
    await page
      .getByRole("group", { name: "Map", exact: true })
      .getByRole("link", { name: /^Heartbeat Nightly export/ })
      .click();
    await expect(page).toHaveURL(/\/projects\/website\?heartbeat=nightly-export$/);
    await expect(page.getByRole("dialog", { name: "Nightly export" })).toContainText(
      "Daily 03:17 · UTC",
    );
  });

  test("opens a heartbeat from its node's panel on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await page.goto("/");
    const runtime = page.getByRole("link", { name: /^Runtime website, Cloudflare Workers/ });
    await expect(runtime.locator(".vf-att")).toHaveText([
      /^Nightly export.*Reported .+ · 1\.4 s$/,
      "Cache warmNot reported yet",
    ]);
    await runtime.click();
    const heartbeats = page.getByRole("dialog").getByRole("region", { name: "Heartbeats" });
    await heartbeats.getByRole("link", { name: /Nightly export/ }).click();
    await expect(page.getByRole("dialog", { name: "Nightly export" })).toContainText("History");
  });

  test("lists heartbeats on the Monitors page, filtered with the monitors", async ({ page }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/monitors");
    const section = page.getByRole("region", { name: "Heartbeats" });
    await expect(section).toContainText("2 heartbeats · scheduled jobs that report their runs");
    const rows = section.getByRole("row");
    // The header, then each heartbeat in topology order.
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText(/Missed\s*due/);
    await expect(rows.nth(1)).toContainText("Nightly exportExample website · website");
    await expect(rows.nth(1)).toContainText("85.71%13 of 14 reported");
    await expect(rows.nth(1)).toContainText("Daily 03:17 · UTC17 3 * * *");
    await expect(rows.nth(1).locator(".hb-bars li")).toHaveCount(14);
    await expect(rows.nth(1).locator(".hb-bars li").last()).toHaveAttribute("data-tone", "missed");
    await expect(rows.nth(2)).toContainText("Waitingnot reported yet");
    await expect(rows.nth(2)).toContainText("Every 6 h after its last pass");

    await page.getByRole("combobox", { name: "Status" }).selectOption("outage");
    await expect(section.getByRole("row")).toHaveCount(2);
    await page.getByRole("searchbox", { name: "Search monitors" }).fill("cache");
    await expect(section).toContainText("No heartbeats match these filters.");
    await page.getByRole("combobox", { name: "Status" }).selectOption("any");
    await expect(section.getByRole("row")).toHaveCount(2);

    // Its panel opens over the Monitors page.
    await page.getByRole("searchbox", { name: "Search monitors" }).fill("");
    await section.getByRole("link", { name: /Nightly export/ }).click();
    await expect(page).toHaveURL(/\/monitors\?heartbeat=nightly-export$/);
    const panel = page.getByRole("dialog", { name: "Nightly export" });
    await expect(panel).toContainText("Heartbeat · website");
    await expect(panel.getByRole("region", { name: "History" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/\/monitors$/);
  });

  test("shows a missed heartbeat's incident with its history in place of checks", async ({
    page,
  }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/incidents/nightly-export-incident");
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toContainText("Nightly export");
    await expect(title.locator(".hb-tile .heart")).toHaveAttribute("data-heart", "missed");
    await expect(page.locator(".page-sub")).toContainText(/Missed \d/);

    const tiles = page.locator(".stat-tile");
    await expect(tiles.nth(1)).toContainText("Nothing reported in 15 min");
    await expect(tiles.nth(2)).toContainText("When it next passes");
    await expect(tiles.nth(4)).toContainText("Missed1Reported 13 of the last 14 times");

    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText("17 3 * * * (Daily 03:17 · UTC)");
    await expect(look).toContainText("15 min to report");
    // Its reporter's last report came before it was due.
    await expect(look).toContainText(/CI box hasn’t sent anything since/);
    await expect(look).toContainText("website · Cloudflare Worker");
    await expect(look.getByRole("link", { name: /Cron Triggers/ })).toBeVisible();
    await expect(look).toContainText("Deploys and provider events on what this heartbeat runs on");
    await expect(look).toContainText("No deploys on what this heartbeat runs on at the time.");
    // A heartbeat can't be checked on demand.
    await expect(look.getByRole("button", { name: "Check again" })).toHaveCount(0);

    const history = page.getByRole("region", { name: "History" });
    await expect(history).toContainText("Nightly export · the last 14 times it was due");
    await expect(history).toContainText("13 of 14 reported · 11 on time · usually 1.4 s");
    await expect(history.locator(".hb-runs li")).toHaveCount(6);
    // A failure's error lines sit in its own row.
    await expect(history.locator(".hb-runs li").nth(2)).toContainText(
      /Failed · 1\.4 s\s*D1_ERROR: query timed out after 30 s/,
    );
    await expect(page.getByRole("region", { name: "Checks around the incident" })).toHaveCount(0);

    const timeline = page.getByRole("region", { name: "Timeline" });
    await expect(timeline.locator(".moment-what")).toHaveText([
      "Due",
      "Incident opened",
      "Alert email sent",
      "Still missing",
    ]);
    await expect(timeline).toContainText("It recovers when it next passes. Next due");

    // The heartbeat's panel opens over the incident.
    await page.getByRole("link", { name: "Open the heartbeat" }).click();
    await expect(page).toHaveURL(/\/incidents\/nightly-export-incident\?heartbeat=nightly-export$/);
    await expect(page.getByRole("dialog", { name: "Nightly export" })).toContainText("History");
  });
});

test.describe("ecosystem filters", () => {
  test("offers no Map or List toggle, keeping the paths as text for screen readers", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByRole("button", { name: "List", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Map", exact: true })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Path to www.example.com" })).toContainText(
      "Deploy main",
    );
  });

  test("labels the map's states in a compact legend", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const legend = page.getByRole("list", { name: "State legend" });
    // Four always, plus "Failed" while a deploy on the map has failed.
    await expect(legend.getByRole("listitem")).toHaveCount(5);
    await expect(legend).toContainText("Not integrated or monitored");
    await expect(legend.locator(".state-icon")).toHaveCount(5);
  });

  test("searches by project, fading back nodes that don't match", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const search = page.getByRole("searchbox", { name: "Search projects and nodes" });
    // The shortcut exists once the search box does, after the ecosystem loads.
    await expect(search).toBeVisible();
    await page.keyboard.press("/");
    await expect(search).toBeFocused();
    await search.fill("inkwell");
    await expect(map.locator(".tframe")).toHaveCount(1);
    await expect(page.getByText("Showing 1 of 2")).toBeVisible();
    await expect(map.locator(".react-flow__node.dimmed")).toHaveCount(0);

    await search.fill("github");
    await expect(map.locator(".tframe")).toHaveCount(2);
    await expect(map.locator(".react-flow__node.highlighted")).toHaveCount(2);
    await expect(map.locator(".react-flow__node.dimmed").first()).toBeVisible();

    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(page.getByText(/Showing \d of/)).toHaveCount(0);
  });

  test("filters by status from the menu or a status tile", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const outage = page.getByRole("button", { name: /^Outage/ });
    await outage.click();
    await expect(outage).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("combobox", { name: "Status" })).toHaveValue("outage");
    await expect(map.locator(".tframe")).toHaveCount(1);
    await expect(map.getByRole("link", { name: /^inkwell\.example\.com: Outage/ })).toBeVisible();
    await outage.click();
    await expect(outage).toHaveAttribute("aria-pressed", "false");
    await expect(map.locator(".tframe")).toHaveCount(2);

    await page.getByRole("combobox", { name: "Status" }).selectOption("operational");
    await expect(map.getByRole("link", { name: /^www\.example\.com: Operational/ })).toBeVisible();
    await expect(map.locator(".tframe")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Suspect/ })).toBeDisabled();
  });

  test("says when nothing matches and clears from there", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("searchbox", { name: "Search projects and nodes" }).fill("nope");
    await expect(page.getByText("Nothing matches “nope”")).toBeVisible();
    await page.locator(".filter-empty").getByRole("button", { name: "Clear filters" }).click();
    await expect(
      page.getByRole("group", { name: "Map", exact: true }).locator(".tframe"),
    ).toHaveCount(2);
  });

  test("shows each bar's check on hover", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const bars = page
      .getByRole("link", { name: /^inkwell\.example\.com: Outage/ })
      .locator(".tn-bars");
    await bars.scrollIntoViewIfNeeded();
    const box = await bars.boundingBox();
    if (box === null) throw new Error("bars not rendered");
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await expect(page.locator(".tooltip")).toContainText("Failed");
    await expect(page.locator(".tooltip")).toContainText("Unexpected status (503)");
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await expect(page.locator(".tooltip")).toContainText("Passed");
    await expect(page.locator(".tooltip")).toContainText(/\d+ ms/);
  });
});

test.describe("ecosystem map", () => {
  test("frames each project and shows live detail on its endpoints", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });

    await expect(map.locator(".tframe")).toHaveCount(2);
    const failing = map.getByRole("link", { name: /^inkwell\.example\.com: Outage/ });
    await expect(failing).toContainText("Incident open 23 min · Unexpected status (503)");
    await expect(failing).toContainText("Down for");
    await expect(failing.locator(".tn-bars i")).toHaveCount(32);
    const healthy = map.getByRole("link", { name: /^www\.example\.com: Operational/ });
    await expect(healthy).toContainText("HTTP 200 · check passed");
    await expect(healthy).toContainText("120ms");
    await expect(
      map.getByRole("link", { name: /^Delivery Deploy main, Workers Builds, Failed/ }),
    ).toBeVisible();
    // Kind and platform share the first line; the status is always shown under the name.
    const repository = map.getByRole("link", { name: /^Repository website, GitHub/ });
    await expect(repository.locator(".tn-top")).toContainText("Repository");
    await expect(repository.locator(".tn-top")).toContainText("GitHub");
    await expect(repository).toContainText("CI passing · main a91f3c0");
    // A project's state counts its monitors in their own words.
    await expect(map.locator(".tframe-head").first()).toContainText("All operational");
    await expect(map.locator(".tframe-head").nth(1)).toContainText("1 outage");
  });

  test("leaves touch on the map to the page, so tablets can scroll over it", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const pane = page.getByRole("group", { name: "Map", exact: true }).locator(".react-flow__pane");
    await expect(pane.first()).toBeVisible();
    for (const touch of await pane.evaluateAll((panes) =>
      panes.map((element) => getComputedStyle(element).touchAction),
    )) {
      expect(touch).toBe("auto");
    }
  });

  test("breaks the line into an endpoint in outage", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    // Into the endpoint in outage, and into the delivery whose deploy failed.
    await expect(map.locator('.wire[data-mode="fail"]')).toHaveCount(2);
    await expect(map.locator('.wire[data-mode="fail"] .wire-break')).toHaveCount(2);
    // Nothing new reached the runtime past the failed deploy, so that line is quiet too.
    await expect(map.locator('.wire[data-mode="ok"]')).toHaveCount(1);
  });

  test("draws solid lines into a Worker that's read, with no endpoint after it", async ({
    page,
  }) => {
    await mockApi(page);
    await withoutEndpoint(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map.locator('.wire[data-mode="ok"]')).toHaveCount(2);
    await expect(map.locator(".wire")).toHaveCount(2);

    await page.setViewportSize({ width: 390, height: 900 });
    await expect(page.locator('.vf-seg[data-mode="ok"]')).toHaveCount(2);
    await expect(page.locator(".vf-seg")).toHaveCount(2);
  });

  test("opens an endpoint's monitor from the keyboard", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("link", { name: /^inkwell\.example\.com: Outage/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/monitors\/inkwell$/);
  });

  test("responds to the pointer: hover highlights a node and a click opens it", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const node = page.getByRole("link", { name: /^Repository website/ });
    const before = await node.evaluate((element) => getComputedStyle(element).backgroundColor);
    await node.hover();
    await expect
      .poll(() => node.evaluate((element) => getComputedStyle(element).backgroundColor))
      .not.toBe(before);
    await page.getByRole("link", { name: /^inkwell\.example\.com: Outage/ }).click();
    await expect(page).toHaveURL(/\/monitors\/inkwell$/);
  });

  test("switches to compact nodes and remembers the choice", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("button", { name: "Compact" }).click();
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map).toHaveAttribute("data-node-style", "compact");
    await page.reload();
    await expect(page.getByRole("button", { name: "Compact" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(map).toHaveAttribute("data-node-style", "compact");
  });

  test("draws each project as a column of nodes on narrow screens", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByRole("group", { name: "Map", exact: true })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: /^Delivery Deploy main, Workers Builds, Failed/ }),
    ).toHaveAttribute("href", "/?node=website-build");
    await expect(
      page.getByRole("link", { name: /^www\.example\.com: Operational/ }),
    ).toHaveAttribute("href", "/monitors/website");
    // The lines into Inkwell's failing endpoint and into the failed deploy break, and light runs
    // down the lines.
    await expect(page.locator('.vf-seg[data-mode="fail"] .vf-break')).toHaveCount(2);
    await expect
      .poll(() => page.evaluate(() => document.querySelectorAll(".vf-comet").length))
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document
              .getAnimations()
              .filter((animation) =>
                (animation.effect as KeyframeEffect).target?.matches(".vf-comet"),
              ).length,
        ),
      )
      .toBeGreaterThan(0);
  });

  test("keeps the phone layout's states but stops its light with reduced motion", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator(".vf-projects")).toHaveAttribute("data-motion", "reduced");
    await expect(page.locator('.vf-seg[data-mode="fail"] .vf-break')).toHaveCount(2);
    const running = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((animation) => (animation.effect as KeyframeEffect).target?.matches(".vf-comet"))
          .length,
    );
    expect(running).toBe(0);
  });

  test("keeps every state but drops the movement with reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    await expect(map).toHaveAttribute("data-motion", "reduced");
    await expect(map.locator('.wire[data-mode="fail"] .wire-break')).toHaveCount(2);
    await expect(map.locator(".wire-core")).toHaveCount(0);
    const animation = await map
      .locator('.tn-endpoint[data-tone="outage"]')
      .evaluate((element) => getComputedStyle(element).animationName);
    expect(animation).toBe("none");
  });

  test("counts down to the next check while monitoring runs", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.getByText(/^Next check in \d+ s$/)).toBeVisible();
  });

  test("hides the countdown when monitoring is disabled", async ({ page }) => {
    await mockApi(page, { scheduler: "disabled" });
    await page.goto("/");
    await expect(page.locator(".banner").getByText("Monitoring is paused.")).toBeVisible();
    await expect(page.getByText(/^Next check in/)).toHaveCount(0);
  });
});

test.describe("system banners", () => {
  test("warns that monitoring is disabled", async ({ page }) => {
    await mockApi(page, { scheduler: "disabled" });
    await page.goto("/");
    await expect(page.locator(".banner").getByText("Monitoring is paused.")).toBeVisible();
  });

  test("alerts when the scheduler is stale", async ({ page }) => {
    await mockApi(page, { scheduler: "stale" });
    await page.goto("/");
    await expect(page.getByRole("alert")).toContainText("Monitoring has stalled.");
    await expect(page.getByRole("alert")).toContainText("12 min ago");
  });

  test("explains a cycle that has never run", async ({ page }) => {
    await mockApi(page, { scheduler: "never_run" });
    await page.goto("/");
    await expect(page.locator(".banner").getByText("Waiting for the first cycle.")).toBeVisible();
  });

  test("flags every monitor failing the same way", async ({ page }) => {
    await mockApi(page, { observerSuspect: true });
    await page.goto("/");
    await expect(
      page.getByText("Every monitor failed the same way in the last cycle."),
    ).toBeVisible();
  });

  test("identifies a Preview and its sample data", async ({ page }) => {
    await mockApi(page, { environment: "preview", scheduler: "disabled" });
    await page.goto("/");
    await expect(page.getByText(/This is a pull-request Preview with sample data/)).toBeVisible();
    await expect(page.locator(".banner").getByText("Monitoring is paused.")).toHaveCount(0);
  });

  test("shows no banner when everything is healthy", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator(".banner")).toHaveCount(0);
  });

  test("asks to sign in again when the Access session has expired", async ({ page }) => {
    await mockApi(page, { unauthorized: true });
    await page.goto("/monitors");
    await expect(page.getByRole("alert")).toHaveText(
      "Your session has expired. Reload the page to sign in again.",
    );
  });
});

test.describe("monitors", () => {
  test("keeps the same order whichever range is chosen", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    const hosts = page.locator(".monitor-table:not(.hb-table) tbody .who-host");
    await expect(page.locator(".check-strip").first()).toBeVisible();
    const order = await hosts.allTextContents();
    for (const range of ["90 d", "1 h", "7 d"]) {
      await page.getByRole("button", { name: range, exact: true }).click();
      expect(await hosts.allTextContents()).toEqual(order);
      await expect(page.locator(".check-strip").first()).toBeVisible();
      expect(await hosts.allTextContents()).toEqual(order);
    }
  });

  test("shows 30 and 90 days, with availability beside the checks that passed", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockApi(page);
    await page.goto("/monitors");
    await page.getByRole("button", { name: "90 d", exact: true }).click();
    await expect(
      page.getByRole("columnheader", { name: /last 90 days a bar is 1 day/ }),
    ).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Availability" })).toBeVisible();
    const inkwell = page.getByRole("row", { name: /inkwell\.example\.com/ });
    await expect(inkwell).toContainText(/\d+\.\d\d% passed of checks/);
    await page.getByRole("button", { name: "30 d", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: /last 30 days/ })).toBeVisible();
  });

  test("exports every monitor's figures as CSV", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    await expect(page.locator(".check-strip").first()).toBeVisible();
    await page.getByText("Export", { exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /^CSV/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^infrared-monitors-24h-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await (await download.createReadStream()).toArray();
    const csv = Buffer.concat(text).toString("utf8");
    const [heading, ...rows] = csv.trimEnd().split("\r\n");
    expect(heading).toContain("Availability %");
    expect(rows.find((row) => row.includes("inkwell.example.com"))).toMatch(/,1,23,/);
  });

  test("exports every heartbeat's figures as their own CSV", async ({ page }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/monitors");
    await expect(page.locator(".check-strip").first()).toBeVisible();
    await page.getByText("Export", { exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /^Heartbeats CSV/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      /^infrared-heartbeats-24h-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    const text = await (await download.createReadStream()).toArray();
    const csv = Buffer.concat(text).toString("utf8");
    const [heading, ...rows] = csv.trimEnd().split("\r\n");
    expect(heading).toBe(
      "Heartbeat,Project,Runs on,Schedule,From (UTC),To (UTC),On time %,Times due,On time,Late,Missed,Failed,Incidents",
    );
    // Due once in the day and missed, which opened an incident.
    expect(rows.find((row) => row.startsWith("Nightly export"))).toMatch(/,0\.000,1,0,0,1,0,1$/);
    expect(rows.find((row) => row.startsWith("Cache warm"))).toMatch(/,,0,0,0,0,0,0$/);
  });

  test("lays out a printable summary of every monitor and incident", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    await page.getByText("Export", { exact: true }).click();
    await page.getByRole("link", { name: /Printable summary/ }).click();
    await expect(page).toHaveURL(/\/summary\?window=24h$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Summary, last 24 hours");
    await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
    const monitors = page.getByRole("region", { name: "Monitors" });
    await expect(monitors.getByRole("row", { name: /inkwell\.example\.com/ })).toContainText(
      "23 min",
    );
    await expect(page.getByRole("region", { name: "Incidents" })).toContainText("Still open");
  });

  test("gives each heartbeat's times on time in the printable summary, apart from availability", async ({
    page,
  }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/summary?window=7d");
    const heartbeats = page.getByRole("region", { name: "Heartbeats" });
    const nightly = heartbeats.getByRole("row", { name: /Nightly export/ });
    await expect(nightly).toContainText("85.71%");
    await expect(nightly).toContainText("6 of 7");
    // Late, missed, failed, incidents.
    await expect(nightly.locator("td").nth(1)).toHaveText("0");
    await expect(nightly.locator("td").nth(2)).toHaveText("1");
    await expect(nightly.locator("td").nth(4)).toHaveText("1");
    await expect(heartbeats.getByRole("row", { name: /Cache warm/ })).toContainText("None yet");
    await expect(page.locator(".summary-note")).toContainText(
      "Heartbeats are separate from availability",
    );
  });

  test("keeps every check cell visible however narrow the strip", async ({ page }) => {
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await mockApi(page);
      await page.goto("/monitors");
      await expect(page.locator(".check-strip").first()).toBeVisible();
      const narrowest = await page.evaluate(() =>
        Math.min(
          ...[...document.querySelectorAll(".check-cell")].map(
            (cell) => cell.getBoundingClientRect().width,
          ),
        ),
      );
      expect(narrowest, `cells at ${String(width)} px`).toBeGreaterThanOrEqual(2);
    }
  });

  test("shows monitors as compact rows on narrow screens", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await page.goto("/monitors");
    await expect(page.getByRole("table")).toHaveCount(0);
    const row = page.getByRole("link", { name: /^inkwell\.example\.com/ });
    await expect(row).toHaveAttribute("href", /\/monitors\//);
    await expect(row).toContainText("Outage");
    await expect(page.getByRole("combobox", { name: /Sort/ })).toBeVisible();
  });

  test("lists every monitor with its state, uptime, response time and checks", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    const rows = page.locator(".monitor-table:not(.hb-table) tbody tr");
    // Outages sort first.
    await expect(rows.first()).toContainText("inkwell.example.com");
    const inkwell = page.getByRole("row", { name: /inkwell\.example\.com/ });
    await expect(inkwell).toContainText("Outage");
    await expect(inkwell).toContainText("down 23 min");
    await expect(inkwell).toContainText(/98\.\d\d%/);
    await expect(inkwell).toContainText("150 ms");
    await expect(
      inkwell.getByRole("img", { name: /last 24 hours: 24 of \d+ checks failed/ }),
    ).toBeVisible();
    // 96 quarter-hour slices don't fit the column at this width, so they join in pairs.
    await expect(page.getByRole("columnheader", { name: /a bar is 30 minutes/ })).toBeVisible();
  });

  test("explains each bar of the check strip on hover", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    const strip = page.getByRole("row", { name: /inkwell\.example\.com/ }).locator(".check-strip");
    const box = await strip.boundingBox();
    if (box === null) throw new Error("strip not rendered");
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await expect(page.locator(".tooltip")).toContainText(/\d+ of \d+ checks failed/);
    await expect(page.locator(".tooltip")).toContainText("Unexpected status (503)");
    await expect(page.locator(".tooltip")).toContainText("30 min");
  });

  test("switches the time range, remembering it", async ({ page }) => {
    // Wide enough that no window's slices need joining.
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockApi(page);
    await page.goto("/monitors");
    await page.getByRole("button", { name: "7 d" }).click();
    await expect(
      page.getByRole("columnheader", { name: /last 7 days a bar is 2 hours/ }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "7 d" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "1 h" }).click();
    await expect(page.getByRole("columnheader", { name: /a bar is 1 check/ })).toBeVisible();
  });

  test("filters by search, status and project, and sorts", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors");
    const rows = page.locator(".monitor-table:not(.hb-table) tbody tr");
    await page.getByRole("searchbox", { name: "Search monitors" }).fill("www");
    await expect(rows).toHaveCount(1);
    await page.getByRole("searchbox", { name: "Search monitors" }).fill("");
    await page.getByRole("combobox", { name: "Status" }).selectOption("outage");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("inkwell.example.com");
    await page.getByRole("combobox", { name: "Status" }).selectOption("any");
    await page
      .getByRole("combobox", { name: "Project" })
      .selectOption({ label: "Example website" });
    await expect(rows.first()).toContainText("www.example.com");
    await page.getByRole("combobox", { name: "Project" }).selectOption("any");
    await page.getByRole("button", { name: "Monitor" }).click();
    await expect(rows.first()).toContainText("inkwell.example.com");
    await page.getByRole("button", { name: /Monitor/ }).click();
    await expect(rows.first()).toContainText("www.example.com");
  });

  test("opens a monitor with its open incident, figures, chart, failures and configuration", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors");
    await page.getByRole("link", { name: /inkwell\.example\.com/ }).click();

    await expect(page.getByRole("heading", { level: 1 })).toContainText("inkwell.example.com");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Outage");
    await expect(
      page.getByRole("link", { name: /Incident open · Unexpected status/ }),
    ).toHaveAttribute("href", "/incidents/inkwell-site");
    const tiles = page.locator(".stat-tiles");
    await expect(tiles).toContainText(/98\.\d\d%/);
    // Beyond the last hour, response times are approximate.
    await expect(tiles).toContainText("≈");
    await expect(tiles).toContainText("Approximate, from passing checks");
    await expect(page.getByRole("region", { name: "Response time" })).toContainText(
      "response times are approximate",
    );
    await expect(tiles).toContainText("23 min in an incident");
    await expect(tiles).toContainText(/24 failed, most recent/);
    await expect(tiles).toContainText("210ms");
    const failures = page.getByRole("region", { name: "Failed checks" });
    await expect(failures).toContainText("Latest 8 of 24, most recent first");
    await expect(failures.locator("tbody tr")).toHaveCount(8);
    await expect(failures.locator("tbody tr").first()).toContainText("Unexpected status (503)");
    const checked = page.getByRole("region", { name: "What's checked" });
    await expect(checked).toContainText('Status 200 and body "ok"');
    await expect(checked).toContainText(
      "Open after 2 failed checks in a row, recover after 2 passing checks",
    );
    const incidents = page.getByRole("region", { name: "Incidents", exact: true });
    // The open incident and an older recovered one.
    await expect(incidents.getByRole("link", { name: /Unexpected status/ })).toHaveCount(2);
    await expect(incidents.getByRole("link", { name: "All for this monitor" })).toBeVisible();
  });

  test("steps through the response-time chart with the keyboard", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    const chart = page.getByRole("img", { name: /Response time over the last 24 hours/ });
    await chart.focus();
    await expect(page.locator(".tooltip")).toContainText("ms median");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".tooltip")).toContainText("95th percentile");
    await expect(page.locator(".tooltip")).toContainText("15 min");
  });

  test("shows exact figures for the last hour and no failures for a healthy monitor", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    await page.getByRole("button", { name: "1 h" }).click();
    await expect(page.getByText("Everything below covers the last 1 hour.")).toBeVisible();
    await expect(page.locator(".stat-tiles")).toContainText("Passing checks only");
    await expect(page.locator(".stat-tiles")).not.toContainText("≈");
    await expect(page.getByRole("region", { name: "Failed checks" })).toContainText(
      "Every check in the last 1 hour passed.",
    );
  });
});

test.describe("provider events on incidents", () => {
  test("shows a provider event that overlapped the incident, as overlap", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents/docs-site");
    const section = page.getByRole("region", { name: "Happening at the same time" });
    const event = section.getByRole("list", { name: "Provider events" }).getByRole("listitem");
    await expect(event).toHaveCount(1);
    await expect(event).toContainText("Increased error rates for Workers in some locations");
    await expect(event).toContainText("Cloudflare · Workers");
    await expect(event).toContainText("Minor");
    await expect(event).toContainText("Began 3 min before this incident opened");
    await expect(
      event.getByRole("link", { name: "www.cloudflarestatus.com (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://www.cloudflarestatus.com/incidents/example");
    await expect(section).toContainText(
      "Checked Cloudflare (Workers, Workers Assets, D1, Workers KV and Workers Builds) and GitHub (Webhooks, Git Operations and Pull Requests).",
    );
    await expect(section).not.toContainText("No provider reported");
  });

  test("says when no provider reported a problem on the endpoint's path", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents/inkwell-site");
    const section = page.getByRole("region", { name: "Happening at the same time" });
    await expect(section).toContainText(
      "No provider reported a problem on this endpoint’s path at the time. Checked GitHub (Git Operations and Pull Requests).",
    );
    await expect(section.getByRole("listitem")).toHaveCount(0);
    await expect(section).toContainText("No deploys on this endpoint’s path at the time.");
  });

  test("shows a deploy on the endpoint's path as timing, with what it replaced and what served", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/incidents/docs-site");
    const section = page.getByRole("region", { name: "Happening at the same time" });
    await expect(section).toContainText("Deploys and provider events on this endpoint’s path");
    const deploy = section.getByRole("list", { name: "Deploys" }).getByRole("listitem");
    await expect(deploy).toHaveCount(1);
    await expect(deploy).toContainText("Deploy main deployed a91f3c0");
    await expect(deploy).toContainText("chore(ci): bump the actions group");
    await expect(deploy).toContainText("Workers Builds · website");
    await expect(deploy).toContainText("Version 2c90d417");
    await expect(deploy).toContainText("Previously ac39280, 7d before");
    await expect(deploy).toContainText("Finished 2 min before this opened");
    await expect(section.locator(".overlap-serving")).toHaveText(
      "Serving a91f3c0 on website, deployed 2 min before this opened.",
    );
    await expect(section).not.toContainText("caused");

    // Its change opens over the incident, and closing it stays on the incident.
    await deploy.getByRole("link", { name: "Commit details" }).click();
    const panel = page.getByRole("dialog", { name: "a91f3c0" });
    await expect(panel).toBeVisible();
    // A node's panel only opens on the Control Room, so its name links there.
    await expect(panel.locator("a.ch-group-name").first()).toHaveAttribute("href", /^\/\?node=/);
    await expect(page).toHaveURL(
      `/incidents/docs-site?commit=${encodeURIComponent(`website:${"a91f3c0".padEnd(40, "4")}`)}`,
    );
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL("/incidents/docs-site");
    await expect(section).toBeVisible();
  });

  test("adds the overlapping deploy and provider event to the copied summary", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mockApi(page);
    await page.goto("/incidents/docs-site");
    await page.getByRole("button", { name: "Copy summary" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(
      "Happening at the same time: Deploy main deployed a91f3c0 “chore(ci): bump the actions group” (",
    );
    expect(copied).toContain(
      "Happening at the same time: Cloudflare reported “Increased error rates for Workers in some locations”",
    );
    // Deploys come before provider events, as on the page.
    expect(copied.indexOf("Deploy main")).toBeLessThan(copied.indexOf("Cloudflare reported"));
  });
});

test.describe("incidents", () => {
  test("shows recovered incidents as compact rows on narrow screens", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await page.goto("/incidents");
    await expect(page.locator(".incident-table")).toHaveCount(0);
    await expect(page.locator(".irow").first()).toContainText("Alert");
  });

  test("sums up the range, charts downtime by day and lists open and recovered incidents", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/incidents");
    const tiles = page.locator(".stat-tiles");
    await expect(tiles).toContainText("Open now1");
    await expect(tiles).toContainText("Incidents4");
    await expect(tiles).toContainText("Median time to recover3min");
    await expect(
      page.getByRole("img", { name: /Downtime by day over the last 30 days/ }),
    ).toBeVisible();

    const open = page.getByRole("list", { name: "Open incidents" });
    await expect(open.getByRole("link")).toContainText("inkwell.example.com is down");
    await expect(open.getByRole("link")).toHaveAttribute("href", "/incidents/inkwell-site");

    const recovered = page.getByRole("region", { name: "Recovered" });
    await expect(recovered.locator("tbody tr:not(.day-row)")).toHaveCount(3);
    await expect(recovered.locator(".day-row").first()).toHaveText("Today");
    const first = recovered.getByRole("row", { name: /www\.example\.com/ }).first();
    await expect(first).toContainText("Timed out");
    await expect(first).toContainText("14 min");
    await expect(recovered.getByText("Alert email failed")).toHaveCount(1);
  });

  test("widens the range and filters by monitor and reason, from the address too", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/incidents");
    const rows = page.getByRole("region", { name: "Recovered" }).locator("tbody tr:not(.day-row)");
    await page.getByRole("button", { name: "90 days" }).click();
    await expect(rows).toHaveCount(4);
    await page.getByRole("combobox", { name: "Reason" }).selectOption("network_error");
    await expect(rows).toHaveCount(1);
    await expect(page).toHaveURL(/reason=network_error/);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(rows).toHaveCount(4);

    await page.goto("/incidents?monitor=inkwell");
    await expect(page.getByRole("combobox", { name: "Monitor" })).toHaveValue("inkwell");
    await expect(rows).toHaveCount(2);
  });

  test("links from a monitor to just its incidents", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors/inkwell");
    await page.getByRole("link", { name: "All for this monitor" }).click();
    await expect(page).toHaveURL(/\/incidents\?monitor=inkwell$/);
    await expect(page.getByRole("combobox", { name: "Monitor" })).toHaveValue("inkwell");
  });

  test("steps through downtime by day with the keyboard", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents");
    await page.getByRole("img", { name: /Downtime by day/ }).focus();
    await expect(page.locator(".tooltip")).toContainText("2 incidents");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".tooltip")).toContainText("No downtime");
  });

  test("explains a recovered incident: where to look, the checks around it and its emails", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto(`/incidents/${FIXTURE.RECOVERED_INCIDENT}`);

    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText("www.example.com");
    await expect(heading).toContainText("Recovered after 14 min");

    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText("No response within 10 seconds");
    await expect(look).toContainText("Only this endpoint failed. The other 1 passed every check.");
    await expect(look.getByRole("heading", { level: 3, name: "Investigate" })).toBeVisible();
    const commits = look.getByRole("link", { name: /Recent commits/ });
    await expect(commits).toHaveAttribute("href", "https://github.com/example/website/commits");
    await expect(commits).toHaveAttribute("target", "_blank");

    const chart = page.getByRole("img", { name: /14 failed out of 40 shown/ });
    await chart.focus();
    await expect(page.locator(".tooltip")).toContainText("Passed");
    for (let step = 0; step < 14; step += 1) await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".tooltip")).toContainText("Timed out");

    const timeline = page.getByRole("region", { name: "Timeline" }).getByRole("listitem");
    await expect(timeline).toHaveCount(8);
    // The deploy on its path, finished 2 minutes before it opened, comes before the first failure.
    await expect(timeline.first()).toContainText("Deploy main deployed a91f3c0");
    await expect(timeline.first()).toContainText(
      "“chore(ci): bump the actions group” · Workers Builds · website.",
    );
    await expect(timeline.first()).toHaveAttribute("data-tone", "deploy");
    await expect(timeline.nth(1)).toContainText("Check failed");
    await expect(timeline.nth(3)).toContainText("Alert email opened");
    await expect(timeline.nth(3)).toContainText(/Sent to Personal inbox, opened \d/);
    await expect(timeline.nth(6)).toContainText("application_error");
    // The Resolved update, written after the recovery email.
    await expect(timeline.last()).toContainText("Resolved");
    const link = timeline.last().getByRole("link", { name: "https://www.example.com/status" });
    await expect(link).toHaveAttribute("href", "https://www.example.com/status");
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    // A recovered incident with updates folds its composer away.
    await expect(page.getByRole("textbox", { name: "Message" })).toBeHidden();
    await page.getByRole("button", { name: "Write an update" }).last().click();
    await expect(page.getByRole("radio", { name: "Resolved" })).toBeChecked();

    const emails = page.getByRole("region", { name: "Email alerts" });
    await expect(emails.getByRole("row", { name: /Recovery/ })).toContainText("application_error");
    await expect(emails.getByRole("row", { name: /Incident alert/ })).toContainText(
      "Personal inbox",
    );
    await expect(emails.getByRole("row", { name: /Incident alert/ })).toContainText(/Opened \d/);
    await expect(page.locator("body")).not.toContainText("@");
  });

  test("shows an open incident's live timer and the endpoints that failed with it", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto(`/incidents/${FIXTURE.OPEN_INCIDENT}`);

    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Open \d+:\d{2}/);
    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText("Every check has failed");
    await expect(look).toContainText("2 endpoints failed together");
    await expect(look).toContainText("They all run on Cloudflare Workers under example.com");
    await expect(look.getByRole("link", { name: "www.example.com" })).toHaveAttribute(
      "href",
      `/incidents/${FIXTURE.RECOVERED_INCIDENT}`,
    );

    const timeline = page.getByRole("region", { name: "Timeline" }).getByRole("listitem");
    await expect(timeline).toHaveCount(6);
    await expect(timeline.last()).toContainText("Still failing");
  });
});

test.describe("incident refresh", () => {
  test("shows a recovery and its emails within seconds, without a reload", async ({ page }) => {
    const recovers: { stage: 0 | 1 | 2 } = { stage: 0 };
    await mockApi(page, { recovers });
    await page.goto(`/incidents/${FIXTURE.OPEN_INCIDENT}`);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText(/Open \d+:\d{2}/);

    // An open incident is read every 10 seconds, not once a minute.
    recovers.stage = 1;
    await page.clock.runFor(10_000);
    await expect(heading).toContainText("Recovered after");
    const emails = page.getByRole("region", { name: "Email alerts" });
    await expect(emails.getByRole("row", { name: /Recovery/ })).toContainText("Sent");

    // Its recovery email is fresh, so it's still read every 10 seconds.
    recovers.stage = 2;
    await page.clock.runFor(10_000);
    await expect(emails.getByRole("row", { name: /Recovery/ })).toContainText("Delivered");
    await expect(emails.getByRole("row", { name: /Incident alert/ })).toContainText("Opened");
  });
});

test.describe("incident updates and notes", () => {
  test("writes an update and a note, then edits and deletes them", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/incidents/${FIXTURE.OPEN_INCIDENT}`);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText("Investigating");
    const card = page.getByRole("region", { name: "Timeline" });
    await expect(card).toContainText("1 update · 1 note");
    await expect(card.getByRole("listitem").nth(4)).toContainText("Internal note");
    await expect(card.getByRole("listitem").nth(4)).toContainText("Private");

    // The header button moves to the message box.
    await page.getByRole("button", { name: "Write an update" }).click();
    const message = page.getByRole("textbox", { name: "Message" });
    await expect(message).toBeFocused();
    // The next update starts on the last status, and nothing posts until something is written.
    await expect(page.getByRole("radio", { name: "Investigating" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Post update" })).toBeDisabled();
    await page.getByText("Identified", { exact: true }).click();
    await message.fill("  A deploy broke page rendering. Rolling it back.  ");
    await expect(card).toContainText("isn’t on the status page, so only you see this");
    const [posted] = await Promise.all([
      page.waitForRequest(
        (request) => request.method() === "POST" && request.url().endsWith("/updates"),
      ),
      page.getByRole("button", { name: "Post update" }).click(),
    ]);
    expect(posted.postDataJSON()).toEqual({
      kind: "update",
      status: "identified",
      message: "  A deploy broke page rendering. Rolling it back.  ",
    });
    await expect(heading).toContainText("Identified");
    await expect(card).toContainText("2 updates · 1 note");
    await expect(message).toHaveValue("");

    // A note has no status, and says it stays private.
    await page.getByText("Internal note", { exact: true }).last().click();
    await expect(page.getByRole("radio", { name: "Identified" })).toHaveCount(0);
    await expect(card).toContainText("Notes stay in infrared");
    await page.getByRole("textbox", { name: "Note" }).fill("Build 3f2a9c1 is the last good one.");
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(card).toContainText("2 updates · 2 notes");
    // Notes never become the written status.
    await expect(heading).toContainText("Identified");

    // Edit the Identified update into Monitoring.
    await card.getByRole("button", { name: /^Edit the identified update/ }).click();
    await card.getByText("Monitoring", { exact: true }).click();
    await card.getByRole("textbox", { name: "Message" }).first().fill("Rolled back. Watching it.");
    await card.getByRole("button", { name: "Save changes" }).click();
    await expect(card).toContainText("Rolled back. Watching it.");
    await expect(card).toContainText(/Edited \d/);
    await expect(heading).toContainText("Monitoring");

    // Delete the first note, only after confirming.
    await card
      .getByRole("button", { name: /^Delete the internal note/ })
      .first()
      .click();
    await expect(card).toContainText("Delete this note?");
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(card).not.toContainText("Rolling back to the previous build");
    await expect(card).toContainText("2 updates · 1 note");
  });

  test("warns that Resolved doesn't close an incident that's still failing", async ({ page }) => {
    await mockApi(page);
    await page.goto(`/incidents/${FIXTURE.OPEN_INCIDENT}`);
    await page.getByText("Resolved", { exact: true }).click();
    await expect(
      page.getByRole("note").filter({ hasText: "Resolved doesn’t close the incident" }),
    ).toContainText("recovers on its own after 2 passing checks in a row");
  });

  test("shows the latest update on the Incidents page, never a note", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents");
    const open = page.getByRole("list", { name: "Open incidents" });
    await expect(open).toContainText("Investigating");
    await expect(open).toContainText("Inkwell is returning errors on every page.");
    await expect(open).not.toContainText("Rolling back");
    const recovered = page.getByRole("region", { name: "Recovered" });
    await expect(recovered.getByRole("columnheader", { name: "Latest update" })).toBeVisible();
    await expect(recovered).toContainText(/Resolved\s*· 1 update/);
    await expect(recovered).toContainText("None written");
  });
});

test.describe("maintenance windows", () => {
  test("schedules a window from the Incidents page and shows it in progress", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents");
    await page.getByRole("button", { name: "Schedule maintenance" }).click();
    const dialog = page.getByRole("dialog", { name: "Schedule maintenance" });
    await expect(dialog).toBeVisible();
    // Nothing can be scheduled until a monitor is chosen.
    await expect(dialog.getByRole("button", { name: "Schedule maintenance" })).toBeDisabled();
    await dialog.getByLabel("What’s happening").fill("Worker migration");
    await dialog.getByRole("button", { name: "30 min" }).click();
    await dialog.getByRole("checkbox", { name: /www\.example\.com/ }).check();
    await expect(dialog.locator(".maint-summary")).toContainText("1 monitor is in maintenance");

    const [request] = await Promise.all([
      page.waitForRequest(
        (candidate) =>
          candidate.url().endsWith("/api/maintenance") && candidate.method() === "POST",
      ),
      dialog.getByRole("button", { name: "Schedule maintenance" }).click(),
    ]);
    expect(request.postDataJSON()).toMatchObject({
      title: "Worker migration",
      startsAt: null,
      minutes: 30,
      monitorIds: ["website"],
    });
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("region", { name: /Maintenance in progress: Worker migration/ }),
    ).toBeVisible();
  });

  test("puts a heartbeat in maintenance beside a monitor", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents");
    await page.getByRole("button", { name: "Schedule maintenance" }).click();
    const dialog = page.getByRole("dialog", { name: "Schedule maintenance" });
    await expect(dialog.getByRole("group", { name: /Monitors and heartbeats/ })).toContainText(
      "0 of 4 selected",
    );
    await dialog.getByLabel("What’s happening").fill("Export rewrite");
    await dialog.getByRole("checkbox", { name: "Nightly export (heartbeat)" }).check();
    await expect(dialog.locator(".maint-summary")).toContainText(
      "1 heartbeat is in maintenance. What they report is still recorded",
    );
    await dialog.getByRole("checkbox", { name: /www\.example\.com/ }).check();
    await expect(dialog.locator(".maint-summary")).toContainText(
      "1 monitor and 1 heartbeat are in maintenance",
    );
    const [request] = await Promise.all([
      page.waitForRequest(
        (candidate) =>
          candidate.url().endsWith("/api/maintenance") && candidate.method() === "POST",
      ),
      dialog.getByRole("button", { name: "Schedule maintenance" }).click(),
    ]);
    expect((request.postDataJSON() as { monitorIds: string[] }).monitorIds.sort()).toEqual([
      "nightly-export",
      "website",
    ]);
    const banner = page.getByRole("region", { name: /Maintenance in progress: Export rewrite/ });
    await expect(banner.locator(".maint-chip")).toHaveText(["Nightly export", "www.example.com"]);
  });

  test("lists upcoming windows and cancels one only after asking once more", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents");
    const card = page.getByRole("region", { name: "Maintenance" });
    await expect(card).toContainText("DNS provider change");
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card.getByRole("button", { name: "Cancel it?" })).toBeVisible();
    await card.getByRole("button", { name: "Cancel it?" }).click();
    await expect(card).toContainText("Nothing scheduled.");
  });

  test("opens the form for one monitor from its page", async ({ page }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    await page.getByRole("button", { name: "Schedule maintenance" }).click();
    const dialog = page.getByRole("dialog", { name: "Schedule maintenance" });
    await expect(dialog.getByRole("checkbox", { name: /www\.example\.com/ })).toBeChecked();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

test.describe("check again now", () => {
  test("checks a monitor on demand and shows what came back in the header, then waits", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    await page.getByRole("button", { name: "Check again now" }).click();
    const line = page.locator(".page-sub");
    await expect(line).toContainText(
      "Your check just now: Responding normally · HTTP 200 in 142 ms",
    );
    await expect(line).not.toContainText("Last check");
    await expect(line).not.toContainText("incident");
    await expect(page.getByRole("status").filter({ hasText: "Responding" })).toContainText(
      "Responding normally. HTTP 200 in 142 ms from www.example.com",
    );
    await expect(page.getByRole("button", { name: /Check again in \d+ s/ })).toBeDisabled();
  });

  test("adds the result to what infrared saw on an open incident", async ({ page }) => {
    await mockApi(page);
    await page.route("**/api/monitors/inkwell/check", (route) =>
      route.fulfill({
        json: {
          monitorId: "inkwell",
          check: {
            checkedAt: new Date().toISOString(),
            outcome: "success",
            failureReason: null,
            statusCode: 200,
            latencyMs: 57,
            assertionPassed: true,
            finalHost: "inkwell.example.com",
          },
        },
      }),
    );
    await page.goto(`/incidents/${FIXTURE.OPEN_INCIDENT}`);
    const look = page.getByRole("region", { name: "Where to look" });
    await look.getByRole("button", { name: "Check again now" }).click();
    const row = look.getByRole("definition").filter({ hasText: "Responding now" });
    await expect(row).toContainText("Responding now · HTTP 200 in 57 ms from inkwell.example.com");
    await expect(row).toContainText("The incident stays open until two automated checks pass.");
    await expect(look.getByRole("term").filter({ hasText: "Your check" })).toBeVisible();
  });

  test("explains the limit when checked too soon", async ({ page }) => {
    await mockApi(page, { checkLimited: true });
    await page.goto("/monitors/website");
    await page.getByRole("button", { name: "Check again now" }).click();
    await expect(page.locator(".page-sub")).toContainText(
      "Already checked in the last 30 seconds.",
    );
    await expect(page.getByRole("button", { name: /Check again in 2\d s/ })).toBeDisabled();
  });
});

test.describe("project and system views", () => {
  test("shows a project's figures, activity, path and history over a range", async ({ page }) => {
    await mockApi(page);
    await page.goto("/projects/website");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Example website");
    await expect(page.getByRole("link", { name: /example-org\/website/ })).toHaveAttribute(
      "href",
      "https://github.com/example-org/website",
    );

    const figures = page.getByRole("region", { name: "In this range" });
    await expect(figures).toContainText("99.89%");
    await expect(figures).toContainText("1 failed · 1 outside the pipeline");
    await expect(figures).toContainText("Longest 14 min");
    await expect(figures).toContainText("3 min 4 s");
    await expect(figures).toContainText("Median of 1 commit");

    // A day with something on it describes itself, and opens that day in the history.
    const activity = page.getByRole("region", { name: "Activity" });
    await expect(
      activity.getByRole("button", { name: /1 deploy, 1 not from a commit/ }),
    ).toBeVisible();
    await expect(activity).toContainText("Tallest bar: 14 min down");

    // The project's path, and what's open on it.
    const now = page.getByRole("region", { name: "Current state" });
    await expect(now.getByRole("region", { name: "Open pull requests" })).toContainText(
      "feat: reading time on posts",
    );
    await expect(now.getByRole("region", { name: "Monitors" })).toContainText("www.example.com");

    const history = page.getByRole("region", { name: "History" });
    await expect(history).toContainText("Add the consent region header");
    await expect(history).toContainText("Kept serving ac39280");
    await expect(history).toContainText("Build 17f71da7 failed");
    await expect(history).toContainText("Live in 3 min 4 s");
    await expect(history).toContainText("website: Rollback · dashboard");
    await expect(history).toContainText("www.example.com was down for 14 min");
    await expect(history).toContainText("1 deploy on its path at the time");
    await expect(history).toContainText(
      "Cloudflare reported “Increased error rates for Workers in some locations”",
    );
    await expect(history).not.toContainText("caused");

    // Filters combine; Everything clears them. A commit's details open over the page.
    const rows = history.locator(".hrow");
    await history.getByRole("button", { name: /^Incidents/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(history).not.toContainText("Add the consent region header");
    await history.getByRole("button", { name: /^Providers/ }).click();
    await expect(rows).toHaveCount(2);
    await history.getByRole("button", { name: /^Everything/ }).click();
    await expect(rows).toHaveCount(5);
    await history.getByRole("link", { name: "Details of commit a91f3c0" }).click();
    await expect(page).toHaveURL(/\/projects\/website\?commit=website%3Aa91f3c0/);
    await expect(page.getByRole("dialog", { name: "a91f3c0" })).toContainText(
      "Commit · Example website",
    );
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page).toHaveURL(/\/projects\/website$/);

    // The range lives in the address.
    const asked = page.waitForRequest(/\/api\/projects\/website\/history\?range=7d/);
    await page
      .getByRole("group", { name: "Range" })
      .getByRole("button", { name: "7 days" })
      .click();
    await asked;
    await expect(page).toHaveURL(/\?range=7d$/);
    await expect(history).toContainText("Showing the last 7 days.");
  });

  test("shows a project's heartbeats in its history and figures, apart from time down", async ({
    page,
  }) => {
    await mockApi(page, { heartbeatMissed: true });
    await page.goto("/projects/website");
    const figures = page.getByRole("region", { name: "In this range" });
    await expect(figures).toContainText("Heartbeats");
    await expect(figures).toContainText("12 of 14 on time");
    // Its open incident isn't time down: the strip's tallest bar is still the endpoint's.
    await expect(page.getByRole("region", { name: "Activity" })).toContainText(
      "Tallest bar: 14 min down",
    );

    const history = page.getByRole("region", { name: "History" });
    // Its open incident, and a failure in maintenance that opened nothing.
    await expect(history).toContainText("Nightly export didn’t report");
    await expect(history).toContainText(/Missed \d/);
    await expect(history).toContainText("Nightly export reported a failure");
    await expect(history).toContainText("In maintenance, so no incident");
    await expect(history.locator(".hrow-log")).toHaveText("D1_ERROR: no such table: exports");

    const rows = history.locator(".hrow");
    await history.getByRole("button", { name: /^Heartbeats/ }).click();
    await expect(rows).toHaveCount(2);
    // Both incidents are incidents; only one is a heartbeat's.
    await history.getByRole("button", { name: /^Heartbeats/ }).click();
    await history.getByRole("button", { name: /^Incidents/ }).click();
    await expect(rows).toHaveCount(2);
    await history.getByRole("button", { name: /^Everything/ }).click();

    // The failure opens its heartbeat's panel over the page.
    await history.getByRole("link", { name: "Open the heartbeat" }).click();
    await expect(page).toHaveURL(/\/projects\/website\?heartbeat=nightly-export$/);
    await expect(page.getByRole("dialog", { name: "Nightly export" })).toBeVisible();
  });

  test("links each project to its page from the map, its monitors and its incidents", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const map = page.getByRole("region", { name: "Map", exact: true });
    await expect(map.getByRole("link", { name: "Example website: history" })).toHaveAttribute(
      "href",
      "/projects/website",
    );
    await page.goto("/monitors/website");
    await expect(page.getByRole("link", { name: "Example website", exact: true })).toHaveAttribute(
      "href",
      "/projects/website",
    );
    await page.goto(`/incidents/${FIXTURE.RECOVERED_INCIDENT}`);
    await expect(page.getByRole("link", { name: "Example website", exact: true })).toHaveAttribute(
      "href",
      "/projects/website",
    );
    // On phones the project's name, icon and repository are one link.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/");
    await page.locator(".vf-title-link").first().click();
    await expect(page).toHaveURL(/\/projects\/website$/);
  });

  test("scrolls 90 days sideways on a phone, starting at today", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page);
    await page.goto("/projects/website?range=90d");
    const scroller = page.locator(".strip-scroll");
    await expect(page.getByRole("region", { name: "Activity" })).toContainText("Today");
    const box = await scroller.evaluate((element) => ({
      wider: element.scrollWidth > element.clientWidth + 100,
      atEnd: element.scrollLeft + element.clientWidth >= element.scrollWidth - 1,
      // The strip, and the line along it, reach the end of what scrolls.
      fullWidth:
        (element.firstElementChild?.getBoundingClientRect().width ?? 0) >= element.scrollWidth - 1,
    }));
    expect(box).toEqual({ wider: true, atEnd: true, fullWidth: true });
  });

  test("shows a busy day's first marks and a count of the rest, without growing", async ({
    page,
  }) => {
    await mockApi(page, { busyDay: true });
    await page.goto("/projects/website");
    const strip = page.getByRole("list", { name: "Deploys and downtime by day" });
    const busy = strip.getByRole("button", { name: /9 deploys/ });
    await expect(busy.locator(".strip-dot")).toHaveCount(4);
    await expect(busy.locator(".strip-more")).toHaveText("+5");
    const fits = (element: Element) => element.scrollHeight <= element.clientHeight;
    expect(await busy.locator(".strip-up").evaluate(fits)).toBe(true);

    // On a phone the 30 columns are too narrow for the number: just the plus.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(busy.locator(".strip-more-count")).toBeHidden();
    await expect(busy.locator(".strip-more")).toBeVisible();
    expect(await busy.locator(".strip-up").evaluate(fits)).toBe(true);
  });

  test("keeps its place when the range changes", async ({ page }) => {
    // A tall window and a slow answer: the last range must hold the page's height meanwhile.
    await page.setViewportSize({ width: 1440, height: 1300 });
    await mockApi(page);
    await page.route(/\/api\/projects\/website\/history\?range=7d/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.fallback();
    });
    await page.goto("/projects/website");
    await expect(page.getByRole("region", { name: "History" })).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 60);
    });
    // Clicked where it is: a locator click would scroll it into view first.
    const seven = await page
      .getByRole("group", { name: "Range" })
      .getByRole("button", { name: "7 days" })
      .boundingBox();
    if (seven === null) throw new Error("expected the range buttons");
    const asked = page.waitForRequest(/\/api\/projects\/website\/history\?range=7d/);
    await page.mouse.click(seven.x + seven.width / 2, seven.y + seven.height / 2);
    await asked;
    await expect(page.getByRole("region", { name: "History" })).toContainText(
      "Showing the last 7 days.",
    );
    expect(await page.evaluate(() => window.scrollY)).toBe(60);
  });

  test("splits the System page into four tabs, each with its own address", async ({ page }) => {
    await mockApi(page);
    await page.goto("/system");
    const tabs = page.getByRole("navigation", { name: "System sections" });
    await expect(tabs.getByRole("link")).toHaveText(["Overview", "Sources", "Alerts", "Usage"]);
    await expect(tabs.getByRole("link", { name: "Sources, needs attention" })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Usage", exact: true })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // The Overview sums up each other tab in a tile that opens it.
    const tiles = page.locator(".section-tiles");
    const sources = tiles.getByRole("link", { name: /^Sources/ });
    await expect(sources).toContainText("3 need attention");
    await expect(sources).toContainText("GitHub: Not installed on example-org/inkwell");
    await expect(sources).toContainText("+ 1 reporter");
    await expect(tiles.getByRole("link", { name: /^Alerts/ })).toContainText(
      "Ready · 2 recipients",
    );
    await expect(tiles.getByRole("link", { name: /^Alerts/ })).toContainText("3 of 100 sent today");
    await expect(tiles.getByRole("link", { name: /^Usage/ })).toContainText("On track");
    await sources.click();
    await expect(page).toHaveURL(/\/system\/sources$/);
    await expect(tabs.getByRole("link", { name: /^Sources/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Away from the Overview, how monitoring is doing stays beside the title.
    await expect(page.locator(".head-state")).toContainText("Monitoring is healthy · last cycle");

    await tabs.getByRole("link", { name: "Usage" }).click();
    await expect(page).toHaveURL(/\/system\/usage$/);
    await expect(page.getByRole("region", { name: "Usage today" })).toBeVisible();

    await page.goto("/system/elsewhere");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not found");
  });

  test("shows the providers infrared runs on, and each source as a tile that opens into its manifest", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/system");

    const providers = page.getByRole("region", { name: "Providers" });
    const cloudflare = providers.getByRole("listitem").filter({ hasText: "Cloudflare" }).first();
    await expect(cloudflare).toContainText(
      "Workers, Workflows, D1, Workers KV and Access: the monitoring cycle, this dashboard and the status page",
    );
    await expect(cloudflare).toContainText("Degraded");
    await expect(cloudflare).toContainText(
      "Workers: Increased error rates for Workers in some locations · since",
    );
    await expect(
      cloudflare.getByRole("link", { name: "details (opens in a new tab)" }),
    ).toHaveAttribute("href", "https://www.cloudflarestatus.com/incidents/example");
    await expect(providers.getByRole("listitem").filter({ hasText: "Resend" })).toContainText(
      "Operational",
    );

    await page.goto("/system/sources");
    const connectors = page.getByRole("region", { name: "Connectors" });
    await expect(connectors).toContainText("Read-only access · status pages read every 5 minutes");
    // Sources that need attention lead, each summed up in a line, with its problem.
    await expect(connectors.locator(".source-name > span:first-child")).toHaveText([
      "GitHub",
      "Domains",
      "Google Cloud status",
      "Cloudflare",
      "Public listings",
      "Certificates",
      "Status pages",
    ]);
    const tile = (name: string) =>
      connectors.locator(".source-tile").filter({ has: page.getByText(name, { exact: true }) });
    const google = tile("Google Cloud status");
    await expect(google).toHaveAttribute("data-tone", "attention");
    await expect(google).toContainText("Not read for 18 min");
    await expect(google).toContainText("The last 4 reads timed out.");

    // A tile opens a panel beneath its row, staying where it is, so the same click closes it.
    // Positions are compared once entrance motion has finished, which can be slow on CI.
    const settle = () =>
      page.waitForFunction(() =>
        document
          .getAnimations()
          .every(
            (animation) =>
              animation.playState !== "running" ||
              animation.effect?.getTiming().iterations === Infinity,
          ),
      );
    const statusTile = tile("Status pages");
    await settle();
    const before = await statusTile.boundingBox();
    await statusTile.getByRole("button").click();
    await expect(page).toHaveURL(/\/system\/sources\?open=statuspage$/);
    await settle();
    expect(await statusTile.boundingBox()).toEqual(before);
    const statuspage = connectors.getByRole("region", { name: "Status pages" });
    await expect(statuspage).toContainText("Atlassian Statuspage summaries");
    await expect(statuspage).not.toContainText("Permissions");
    await expect(statuspage).toContainText(
      "www.cloudflarestatus.com, www.githubstatus.com, resend-status.com",
    );
    await expect(statuspage).toContainText(
      "Component states, provider incidents and maintenance · 90 days",
    );
    await expect(statuspage.getByRole("listitem").filter({ hasText: "GitHub" })).toContainText(
      "2 min ago",
    );
    if (before !== null) {
      await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
    }
    await expect(page).toHaveURL(/\/system\/sources$/);
    await expect(connectors.getByRole("region")).toHaveCount(0);

    // A neighbour in the same row takes over the panel without anything moving.
    const listingsTile = tile("Public listings");
    const certificatesTile = tile("Certificates");
    const settled = async () => {
      await settle();
      const boxes = [certificatesTile, listingsTile, connectors.locator(".source-body")].map((at) =>
        at.boundingBox(),
      );
      return (await Promise.all(boxes)).map((box) => box && { x: box.x, y: box.y });
    };
    await listingsTile.getByRole("button").click();
    await expect(connectors.getByRole("region", { name: "Public listings" })).toBeVisible();
    const placed = await settled();
    await certificatesTile.getByRole("button").click();
    await expect(connectors.getByRole("region", { name: "Certificates" })).toBeVisible();
    expect(await settled()).toEqual(placed);
    await listingsTile.getByRole("button").click();
    const listings = connectors.getByRole("region", { name: "Public listings" });
    await expect(connectors.getByRole("region")).toHaveCount(1);
    await expect(listingsTile).toContainText("No credentials");
    await expect(listings).not.toContainText("Permissions");
    await expect(listings).toContainText(
      "marketplace.visualstudio.com, open-vsx.org, registry.npmjs.org",
    );
    await expect(listings).toContainText("Listings · 2 read");
    await expect(listings.getByRole("list", { name: "Listings" })).toContainText(
      "Open VSX · atlas/inkwell",
    );

    // A link can open a tile.
    await page.goto("/system/sources?open=github");
    const github = connectors.getByRole("region", { name: "GitHub", exact: true });
    await expect(tile("GitHub").getByRole("button")).toHaveAttribute("aria-expanded", "true");
    await expect(github).toContainText("GitHub App");
    await expect(github).toContainText(
      "Metadata · read, Actions · read, Checks · read, Commit statuses · read, Deployments · read and Pull requests · read",
    );
    await expect(github).toContainText("api.github.com");
    await expect(github).toContainText("Commits, runs, pull requests and previews · 90 days");
    await expect(github.getByRole("listitem").filter({ hasText: "GitHub App" })).toContainText(
      "4 min ago",
    );
    // Repositories read are a compact grid; one that failed gets its own row, with why.
    const repositories = github.getByRole("list", { name: "Repositories" });
    await expect(repositories.getByRole("listitem")).not.toHaveCount(0);
    await expect(repositories).not.toContainText("example-org/inkwell");
    await expect(
      github.getByRole("listitem").filter({ hasText: "example-org/inkwell" }),
    ).toContainText("Not read");
    await expect(github).toContainText("Not installed on example-org/inkwell");
    await expect(github.getByRole("listitem").filter({ hasText: "Webhook" })).toContainText(
      "1 min ago",
    );

    await page.goto("/system/sources?open=cloudflare");
    const cloudflareConnector = connectors.getByRole("region", { name: "Cloudflare", exact: true });
    await expect(tile("Cloudflare")).toContainText("Account API token");
    await expect(cloudflareConnector).toContainText(
      "Workers Metadata Read-Only, specified Workers · read",
    );
    await expect(cloudflareConnector).toContainText("api.cloudflare.com");
    await expect(cloudflareConnector).toContainText(
      "Deployments and resource bindings and schedules · 90 days",
    );
    await expect(
      cloudflareConnector.getByRole("listitem").filter({ hasText: "Account token" }),
    ).toContainText("3 min ago");
    await expect(
      cloudflareConnector.getByRole("list", { name: "Workers" }).getByRole("listitem"),
    ).toContainText(["website"]);
    await expect(cloudflareConnector).toContainText(/Workers · \d+ read/);
    await expect(
      cloudflareConnector.getByRole("listitem").filter({ hasText: "Credential guard" }),
    ).toContainText("Can’t read Worker code · checked 2 h ago");
  });

  test("opens a source's details beneath its own row at every width", async ({ page }) => {
    await mockApi(page);
    for (const width of [1280, 900, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const id of ["statuspage", "domains"]) {
        await page.goto(`/system/sources?open=${id}`);
        const panel = page.locator(".source-body");
        await expect(panel).toBeVisible();
        await page.waitForFunction(() =>
          document
            .getAnimations()
            .every(
              (animation) =>
                animation.playState !== "running" ||
                animation.effect?.getTiming().iterations === Infinity,
            ),
        );
        const layout = await page.evaluate(() => {
          const top = (element: Element) => element.getBoundingClientRect().top;
          const bottom = (element: Element) => element.getBoundingClientRect().bottom;
          const body = document.querySelector(".source-body");
          const opened = document.querySelector(".source-tile[data-open]");
          const tiles = [...document.querySelectorAll(".source-tile")];
          if (body === null || opened === null) return null;
          const above = tiles.filter((tile) => bottom(tile) <= top(body));
          return {
            // Every tile is wholly above or below the panel, and the opened one is in the row just above it.
            split: tiles.every((tile) => bottom(tile) <= top(body) || top(tile) >= bottom(body)),
            lastRow: Math.max(...above.map(top)) === top(opened),
          };
        });
        expect(layout, `${id} at ${String(width)} px`).toEqual({ split: true, lastRow: true });
      }
    }
  });

  test("says when the watchdog's last ping got no answer", async ({ page }) => {
    await mockApi(page, { watchdogFailing: true });
    await page.goto("/system");
    const watchdog = page
      .getByRole("region", { name: "Monitoring health" })
      .locator(".stat-tile")
      .filter({ hasText: "Watchdog" });
    await expect(watchdog).toContainText("No answer");
    await expect(watchdog).toContainText("Better Stack · 1 min ago");
  });

  test("shows health and cycle durations, then usage, the deployment and the email channel on their tabs", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/system");

    const health = page.getByRole("region", { name: "Monitoring health" });
    await expect(health).toContainText("Monitoring is healthy.");
    await expect(health).toContainText("Failures differ by monitor");
    const watchdog = health.locator(".stat-tile").filter({ hasText: "Watchdog" });
    await expect(watchdog).toContainText("Pinging");
    await expect(watchdog).toContainText(/Better Stack · \d+ s ago/);

    const chart = page.getByRole("img", {
      name: /cycles ran, the slowest took 10\.4 s, 1 over 5 s/,
    });
    await chart.focus();
    await expect(page.locator(".tooltip")).toContainText("2 checked");
    // Step back to the slow cycle, about 12 minutes ago (the page's clock may be a minute on).
    const tooltip = page.locator(".tooltip");
    for (let step = 0; step < 14 && !(await tooltip.innerText()).includes("10.4 s"); step += 1) {
      await page.keyboard.press("ArrowLeft");
    }
    await expect(tooltip).toContainText("10.4 s");

    await page.goto("/system/usage");
    const usage = page.getByRole("region", { name: "Usage today" }).getByRole("list", {
      name: "Measures",
    });
    await expect(usage.getByRole("listitem")).toHaveCount(5);
    const steps = usage.getByRole("listitem").filter({ hasText: "Workflow steps" });
    await expect(steps).toContainText("1,440 by midnight");
    await expect(steps).toContainText("9% of included");
    await expect(steps).toContainText("Included 16,667 a day");
    await expect(steps).toContainText("On track");
    await expect(usage.getByRole("listitem").filter({ hasText: "Requests" })).toContainText(
      "1% of included",
    );
    await expect(usage.getByRole("listitem").filter({ hasText: "D1 rows read" })).toContainText(
      "under 1% of included",
    );
    await expect(usage.getByRole("listitem").filter({ hasText: "Alert emails" })).toContainText(
      "Resend Free 100 a day",
    );
    await expect(page.getByRole("region", { name: "Usage today" })).toContainText(
      "a day’s share of what Workers Paid includes each month",
    );
    await expect(page.getByRole("region", { name: "Usage today" })).not.toContainText("Free-plan");

    const deployment = page.getByRole("region", { name: "This deployment" });
    await expect(deployment).toContainText("a1b2c3d4");
    await expect(deployment).toContainText("Release0.1.0 · 0.2.0 available");
    await expect(deployment.getByRole("link", { name: "0.2.0 available" })).toHaveAttribute(
      "href",
      "https://www.npmjs.com/package/getinfrared/v/0.2.0",
    );
    await expect(deployment).toContainText("2 monitors (limit 24)");
    await expect(deployment.locator("code[title^='sha256-']")).toHaveText(/^[0-9a-f]{8}$/);

    const retention = page.getByRole("region", { name: "Data retention" });
    await expect(retention).toContainText("Check results30 days");
    await expect(retention).toContainText("Kept indefinitely");

    // Each console link is named after the install's Worker, acme-ops in the fixtures.
    const consoles = page.getByRole("region", { name: "Consoles" });
    await expect(consoles.getByRole("link", { name: /Builds/ })).toHaveAttribute(
      "href",
      /\/workers\/services\/view\/acme-ops\/production\/builds$/,
    );
    await expect(consoles.getByRole("link", { name: /Monitoring cycle/ })).toHaveAttribute(
      "href",
      /\/workers\/workflows\/acme-ops-monitor-cycle$/,
    );
    await expect(
      consoles.getByRole("link", { name: /infrared releases and issues/ }),
    ).toHaveAttribute("href", "https://github.com/harrison-jennings/infrared");

    await page.goto("/system/alerts");
    const alerts = page.getByRole("region", { name: "Alerts" });
    await expect(alerts).toContainText("Ready");
    await expect(alerts).toContainText("Personal inbox, Recipient 2");
    await expect(alerts).toContainText("Delivered, opened and bounced, from Resend's webhook");
    await expect(alerts).toContainText("3 of 100 allowed");
    await expect(alerts).toContainText("Incident alert, delivered");
  });

  test("shows each reporter's key, nodes and day, with a snippet to copy", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mockApi(page);
    await page.goto("/system/sources");
    const card = page.getByRole("region", { name: "Report it yourself" });
    const reporter = card.getByRole("region", { name: "gitlab-ci" });
    await expect(reporter).toContainText("Key set");
    await expect(reporter).toContainText("POST /hooks/events/gitlab-ci");
    await expect(reporter).toContainText("stock-api (repository), Deploy (delivery)");
    await expect(reporter).toContainText(
      "14 accepted · 2 duplicate · 1 refused, last signed too long ago at",
    );
    await expect(reporter).toContainText("Still accepted, last used 26 h ago");
    // The snippet signs with the reporter's own key, never one from infrared.
    const code = reporter.locator(".rep-code");
    await expect(code).toContainText('"node":"stock-api-repo","kind":"ci"');
    await expect(code).toContainText("https://infrared.example.com/hooks/events/gitlab-ci");
    await expect(code).toContainText("$INFRARED_REPORT_KEY");
    await reporter.getByRole("button", { name: "Worker" }).click();
    await expect(reporter.getByRole("button", { name: "Worker" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(code).toContainText("env.INFRARED_REPORT_KEY");
    await reporter.getByRole("button", { name: "Copy snippet" }).click();
    await expect(reporter.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      "async function report(env, body)",
    );
  });

  test("shows each listed domain's DNS and registration on the Monitors page, and when a read has gone stale", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors");
    const section = page.getByRole("region", { name: "Domains", exact: true });
    const dotCom = section.getByRole("region", { name: "example.com", exact: true });
    await expect(dotCom.locator(".domain-hosts")).toHaveText("www · inkwell");
    await expect(dotCom.locator(".state-pill")).toHaveAttribute("data-tone", "operational");
    await expect(dotCom.locator(".state-pill")).toHaveText("Renews in 200 d");
    await expect(dotCom).toContainText(
      "kara.ns.cloudflare.com, rob.ns.cloudflare.com · unchanged since",
    );
    await expect(dotCom).toContainText("Signed and validating");
    await expect(dotCom).toContainText("All 2 resolve");
    await expect(dotCom).toContainText("from rdap.verisign.com");
    await expect(dotCom).toContainText("Example Registrar, Inc.");
    await expect(dotCom).toContainText("client transfer prohibited");
    await expect(dotCom).toContainText("DNS read 2 h ago");
    await expect(dotCom).toContainText("Registration read 5 h ago");
    await expect(dotCom).not.toContainText("Last try");

    const dotAu = section.getByRole("region", { name: "example.com.au" });
    await expect(dotAu.locator('.state-pill[data-tone="attention"]')).toHaveText([
      "DNSSEC broken",
      /^Name servers changed/,
    ]);
    await expect(dotAu.locator(".domain-mark")).toHaveAttribute("data-warn", "true");
    await expect(dotAu).toContainText(
      /(5 Nov 2028|Nov 5, 2028) · declared in the topology; the registry doesn’t publish it/,
    );
    await expect(dotAu).toContainText("Broken: answers fail validation");
    await expect(dotAu).toContainText("shop.example.com.au has no address");
    await expect(dotAu).toContainText(/ · changed /);
    // A stale read is amber and says why; a failed try being retried leaves the last answer standing.
    await expect(dotAu.locator(".dom-read-stale")).toHaveText(/^DNS not read since \S/);
    await expect(dotAu).toContainText(
      "Last try 20 min ago: read failed · HTTP 503. Trying again hourly.",
    );
    await expect(dotAu).toContainText("Registration read 20 h ago");
    await expect(dotAu).toContainText(
      "Last try 50 min ago: read failed · HTTP 429. Trying again hourly.",
    );

    // The connector lists the RDAP servers this install reads, and points here.
    await page.goto("/system/sources?open=domains");
    const connector = page
      .getByRole("region", { name: "Connectors" })
      .getByRole("region", { name: "Domains" });
    await expect(connector).toContainText(
      "cloudflare-dns.com, data.iana.org, rdap.verisign.com, rdap.cctld.au",
    );
    // The tile, and each domain's line for each read, tell the same story.
    const tile = page.locator(".source-tile").filter({ hasText: "Domains" });
    await expect(tile).toHaveAttribute("data-tone", "attention");
    await expect(tile.locator(".source-state")).toHaveText(/^DNS not read since \S/);
    await expect(tile).toContainText("example.com.au: Read failed · HTTP 503");
    const reads = (domain: string) => connector.getByRole("list", { name: domain, exact: true });
    await expect(reads("example.com").locator(".state-word")).toHaveText([
      "Read 2 h ago",
      "Read 5 h ago",
    ]);
    for (const state of await reads("example.com").locator(".state-word").all()) {
      await expect(state).toHaveAttribute("data-tone", "operational");
    }
    const au = reads("example.com.au").getByRole("listitem");
    await expect(au.nth(0).locator(".state-word")).toHaveAttribute("data-tone", "attention");
    await expect(au.nth(0)).toContainText("Every 6 hours");
    await expect(au.nth(1).locator(".state-word")).toHaveAttribute("data-tone", "operational");
    await expect(au.nth(1)).toContainText("Daily, from rdap.cctld.au");
    await expect(au.nth(1)).toContainText("Read 20 h ago");
    await expect(au.nth(1)).toContainText(
      "Last try 50 min ago: read failed · HTTP 429. Trying again hourly.",
    );
    await connector.getByRole("link", { name: "Monitors page" }).click();
    await expect(page).toHaveURL(/\/monitors#domains$/);
    await expect(page.getByRole("region", { name: "Domains", exact: true })).toBeInViewport();
  });

  test("shows a domain's warnings in its project's header and under its endpoints, never as an outage", async ({
    page,
  }) => {
    await mockApi(page, { domainWarnings: true });
    await page.goto("/monitors");
    const dotCom = page
      .getByRole("region", { name: "Domains", exact: true })
      .getByRole("region", { name: "example.com", exact: true });
    // Inside 30 days, so it needs attention, as do the name servers that just changed.
    await expect(dotCom.locator(".state-pill")).toHaveText([
      /^Name servers changed/,
      "Renews in 9 d",
    ]);
    await expect(dotCom.locator(".state-pill").last()).toHaveAttribute("data-tone", "attention");

    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const head = map.locator(".tframe-head").first();
    // The website's deploy failed, and that's still what its state says.
    await expect(head).not.toContainText("Outage");
    const renews = head.getByRole("link", { name: "example.com renews in 9 d" });
    await expect(renews).toHaveAttribute("href", "/monitors/website");
    await expect(
      head.getByRole("link", { name: "example.com name servers changed · 2 d ago" }),
    ).toBeVisible();

    const row = map.getByRole("link", {
      name: "Domain example.com of www.example.com: Renews in 9 d. Open its monitor.",
    });
    await expect(row).toHaveAttribute("href", "/monitors/website");
    await expect(row).toHaveAttribute("data-run", "attention");
    await expect(row.locator(".tn-domain")).toBeVisible();
    await expect(
      map.getByRole("link", {
        name: /^Domain example.com of www.example.com: Name servers changed/,
      }),
    ).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(/\/monitors\/website$/);
  });

  test("lists a domain's warnings under its endpoint on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await mockApi(page, { domainWarnings: true });
    await page.goto("/");
    const endpoint = page.getByRole("link", { name: /^www\.example\.com: Operational/ });
    await expect(endpoint.locator(".vf-att")).toHaveText([
      "example.comRenews in 9 d",
      "example.comName servers changed · 2 d ago",
    ]);
    await expect(endpoint.locator(".vf-att-domain")).toHaveCount(2);
    await expect(endpoint).toHaveAccessibleName(
      /Domain example\.com, Renews in 9 d\. Domain example\.com, Name servers changed · 2 d ago\./,
    );
  });

  test("shows a monitor's domain, with its warnings beside its state", async ({ page }) => {
    await mockApi(page, { domainWarnings: true });
    await page.goto("/monitors/website");
    const title = page.getByRole("heading", { level: 1 });
    await expect(title.locator('.state-pill[data-tone="attention"]')).toHaveText([
      "Renews in 9 d",
      "Name servers changed · 2 d ago",
    ]);
    const card = page.getByRole("region", { name: "Domain" });
    await expect(card.locator(".card-note")).toHaveText("example.com");
    await expect(card).toContainText("ana.ns.cloudflare.com, rob.ns.cloudflare.com · changed");
    await expect(card).toContainText("Signed and validating");
    await expect(card).toContainText("www.example.com resolves");
    await expect(card).toContainText("from rdap.verisign.com");
    await expect(card).toContainText("DNS read 2 h ago");
    await expect(card.getByRole("link", { name: "Every listed domain" })).toHaveAttribute(
      "href",
      "/monitors#domains",
    );
  });

  test("shows a monitor's domain without warnings when nothing needs attention", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    await expect(
      page.getByRole("heading", { level: 1 }).locator('.state-pill[data-tone="attention"]'),
    ).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Domain" })).toContainText(
      "kara.ns.cloudflare.com, rob.ns.cloudflare.com · unchanged since",
    );
  });

  test("says what DNS last said while an incident that failed without a response is open", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await mockApi(page, { domainWarnings: true });
    await page.goto("/incidents/inkwell-site");
    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText("inkwell.example.com resolves · read 2 h ago");
    await expect(look).toContainText("Signed and validating");
    await expect(look).toContainText("example.com renews in 9 d; name servers changed · 2 d ago");
    await look.getByRole("button", { name: "Copy summary" }).click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain("DNS: inkwell.example.com resolves · read 2 h ago.");
    expect(copied).toContain("Domain: example.com renews in 9 d; name servers changed · 2 d ago.");
  });

  test("leaves DNS out of an incident that got a response", async ({ page }) => {
    await mockApi(page);
    await page.goto("/incidents/inkwell-site");
    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText("First failed");
    await expect(look).not.toContainText("DNSSEC");
  });

  test("shows a monitor's certificate, and on the Sources tab each host's read", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/monitors/website");
    const card = page.getByRole("region", { name: "Certificate" });
    await expect(card.locator(".card-note")).toHaveText("www.example.com");
    await expect(card).toContainText(/ · in 70 d$|in 70 d/);
    await expect(card).toContainText("Google Trust Services");
    await expect(card).toContainText("www.example.com, *.example.com");
    await expect(card).toContainText("Certificate read 3 h ago");
    await expect(
      page.getByRole("heading", { level: 1 }).locator('.state-pill[data-tone="attention"]'),
    ).toHaveCount(0);

    await page.goto("/system/sources?open=certificates");
    const tile = page.locator(".source-tile").filter({ hasText: "Certificates" });
    await expect(tile).toHaveAttribute("data-tone", "operational");
    await expect(tile.locator(".source-state")).toHaveText("Read 3 h ago");
    await expect(tile).toContainText("2 hosts");
    await expect(tile).toContainText("No credentials");
    const connector = page
      .getByRole("region", { name: "Connectors" })
      .getByRole("region", { name: "Certificates" });
    await expect(connector).toContainText("api.certspotter.com");
    await expect(connector.locator(".feed-row").first()).toContainText(
      /www\.example\.comExpires .+ · Google Trust ServicesRead 3 h ago/,
    );
  });

  test("shows an overdue certificate renewal on its monitor, endpoint and project, never as an outage", async ({
    page,
  }) => {
    await mockApi(page, { certificateWarning: true });
    await page.goto("/monitors/website");
    await expect(
      page.getByRole("heading", { level: 1 }).locator('.state-pill[data-tone="attention"]'),
    ).toHaveText(["Certificate expires in 9 d"]);
    const card = page.getByRole("region", { name: "Certificate" });
    await expect(card.locator('dd[data-tone="attention"]')).toContainText(
      "expires in 9 d · not renewed",
    );

    await page.goto("/");
    const map = page.getByRole("group", { name: "Map", exact: true });
    const head = map.locator(".tframe-head").first();
    await expect(head).not.toContainText("Outage");
    await expect(
      head.getByRole("link", { name: "www.example.com certificate expires in 9 d" }),
    ).toHaveAttribute("href", "/monitors/website");
    const row = map.getByRole("link", {
      name: "Certificate www.example.com of www.example.com: Expires in 9 d. Open its monitor.",
    });
    await expect(row).toHaveAttribute("href", "/monitors/website");
    await expect(row).toHaveAttribute("data-run", "attention");
    await expect(row.locator(".tn-domain svg rect")).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 900 });
    const endpoint = page.getByRole("link", { name: /^www\.example\.com: Operational/ });
    await expect(endpoint.locator(".vf-att").first()).toHaveText("www.example.comExpires in 9 d");
    await expect(endpoint.locator(".vf-att-domain svg rect")).toHaveCount(1);
  });

  test("says what the certificate last said while an incident that failed without a response is open", async ({
    page,
  }) => {
    await mockApi(page, { domainWarnings: true });
    await page.goto("/incidents/inkwell-site");
    const look = page.getByRole("region", { name: "Where to look" });
    await expect(look).toContainText(/Expires .+ · Google Trust Services/);
  });

  test("runs a failure drill: confirm, simulate an incident, then end it", async ({ page }) => {
    await mockApi(page);
    await page.goto("/system/alerts");
    const drill = page.getByRole("region", { name: "Failure drill" });
    await expect(drill).toContainText("Test zone");
    await expect(drill).toContainText("Not running");
    await drill.getByRole("button", { name: "Simulate incident" }).click();
    const confirm = drill.getByRole("alertdialog");
    await expect(confirm).toContainText("emails Personal inbox and Recipient 2");
    await confirm.getByRole("button", { name: "Simulate incident" }).click();
    await expect(drill).toContainText("Simulating an incident");
    await expect(
      page.getByRole("status").filter({ hasText: "Failure drill running." }),
    ).toBeVisible();
    await drill.getByRole("button", { name: "End simulation" }).click();
    await expect(drill).toContainText("Recovering");
  });

  test("shows a running drill across the app", async ({ page }) => {
    await mockApi(page, { drillActive: true });
    await page.goto("/");
    const banner = page.getByRole("status").filter({ hasText: "Failure drill running." });
    await expect(banner).toContainText("Its target is failing");
    await banner.getByRole("link", { name: "Test zone" }).click();
    await expect(page).toHaveURL(/\/system\/alerts$/);
    await expect(page.getByRole("region", { name: "Failure drill" })).toContainText(
      "Simulating an incident",
    );
    // The Overview's Alerts tile says so too.
    await page.goto("/system");
    await expect(
      page.locator(".section-tiles").getByRole("link", { name: /^Alerts/ }),
    ).toContainText("Drill: simulating");
  });

  test("flags the email cap once it's reached", async ({ page }) => {
    await mockApi(page, { emailsCapped: true });
    await page.goto("/system");
    const tabs = page.getByRole("navigation", { name: "System sections" });
    await expect(tabs.getByRole("link", { name: "Usage, needs attention" })).toBeVisible();
    await expect(
      page.locator(".section-tiles").getByRole("link", { name: /^Usage/ }),
    ).toContainText("Cap reached");
    await page.goto("/system/usage");
    await expect(
      page
        .getByRole("list", { name: "Measures" })
        .getByRole("listitem")
        .filter({ hasText: "Alert emails" }),
    ).toContainText("Cap reached");
    await page.goto("/system/alerts");
    await expect(page.getByRole("region", { name: "Alerts" })).toContainText("100 of 100 allowed");
  });

  test("explains that a Preview never runs checks or sends email", async ({ page }) => {
    await mockApi(page, { environment: "preview" });
    await page.goto("/system");
    await expect(page.getByRole("region", { name: "Monitoring health" })).toContainText(
      "This Preview never runs checks.",
    );
    await expect(
      page.locator(".section-tiles").getByRole("link", { name: /^Alerts/ }),
    ).toContainText("Previews never send email");
    await page.goto("/system/alerts");
    await expect(page.locator(".head-state")).toContainText("This Preview never runs checks");
    const alerts = page.getByRole("region", { name: "Alerts" });
    await expect(alerts).toContainText("Off");
    await expect(alerts).toContainText(
      "Previews never send email. The counts below are sample data.",
    );
  });

  test("shows a not-found page for unknown addresses", async ({ page }) => {
    await mockApi(page);
    await page.goto("/nowhere");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not found");
  });
});

test.describe("accessibility and layout", () => {
  test("shows the mark, the wordmark and an open-incident count in the header", async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto("/");
    const header = page.getByRole("banner");
    await expect(
      header.getByRole("link", { name: "infrared, ground control for your stack" }),
    ).toBeVisible();
    // One mark per theme is drawn; the current theme's shows.
    await expect(header.locator(".hot-spot circle:visible")).toHaveCount(9);
    await expect(
      header.getByRole("link", { name: "Incidents, 1 open", exact: true }),
    ).toBeVisible();
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/favicon.svg");
  });

  test("keeps the mark still when reduced motion is requested", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator(".hot-spot-dark animate")).toHaveCount(18);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(page.locator(".hot-spot-dark animate")).toHaveCount(0);
  });

  test("offers a skip link that moves focus to the main content", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toBeFocused();
  });

  test("navigates between views with the keyboard", async ({ page }) => {
    await mockApi(page);
    await page.goto("/");
    await page.getByRole("link", { name: "Monitors", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/monitors$/);
    await expect(page.getByRole("link", { name: "Monitors", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  for (const width of [360, 768, 1024]) {
    test(`fits a ${String(width)} px screen without sideways scrolling or hidden columns`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockApi(page);
      for (const path of [
        "/",
        "/monitors",
        "/monitors/website",
        "/incidents",
        `/incidents/${FIXTURE.OPEN_INCIDENT}`,
        `/incidents/${FIXTURE.RECOVERED_INCIDENT}`,
        "/summary?window=30d",
        "/system",
        "/system/sources?open=github",
        "/system/alerts",
        "/system/usage",
        "/projects/website",
      ]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        const hidden = await page.evaluate(() => {
          const page = document.documentElement.scrollWidth - window.innerWidth;
          // Content tucked away in a sideways scroller counts too.
          const scrollers = [...document.querySelectorAll("main *")].filter((element) => {
            const overflow = getComputedStyle(element).overflowX;
            return (
              (overflow === "auto" || overflow === "scroll") &&
              element.scrollWidth > element.clientWidth + 1
            );
          });
          return { page, scrollers: scrollers.length };
        });
        expect(hidden, `${path} should fit`).toEqual({ page: 0, scrollers: 0 });
      }
      await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
    });
  }
});
