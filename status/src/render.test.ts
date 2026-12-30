import { describe, expect, it } from "vitest";
import type { PublicDay, PublicSnapshot } from "../../src/shared/status";
import { handle, readable, SECURITY_HEADERS } from "./index";
import { escapeHtml, percent, renderPage } from "./render";

const NOW = Date.parse("2026-11-28T12:08:00Z");

function days(count: number, overrides: Record<number, Partial<PublicDay>> = {}): PublicDay[] {
  return Array.from({ length: count }, (_, index) => ({
    date: new Date(Date.parse("2026-11-28T00:00:00Z") - (count - 1 - index) * 86_400_000)
      .toISOString()
      .slice(0, 10),
    availability: 1,
    downMinutes: 0,
    maintenanceMinutes: 0,
    ...overrides[index],
  }));
}

function snapshot(overrides: Partial<PublicSnapshot> = {}): PublicSnapshot {
  return {
    version: 1,
    generatedAt: new Date(NOW - 30_000).toISOString(),
    page: {
      title: "example.com",
      link: "https://www.example.com/",
      icon: "/icons/example.svg",
      timeZone: "Australia/Sydney",
      profiles: [
        { platform: "github", url: "https://github.com/example" },
        { platform: "linkedin", url: "https://www.linkedin.com/in/example/" },
      ],
    },
    groups: [
      {
        name: "example.com",
        components: [
          {
            name: "Website",
            link: "https://www.example.com/",
            icon: "/icons/example.svg",
            state: "operational",
            uptime: 0.99987,
            days: days(90, {
              60: { availability: 0.98, downMinutes: 22 },
              30: { maintenanceMinutes: 60 },
            }),
          },
          {
            name: "Docs",
            link: null,
            icon: null,
            state: "operational",
            uptime: 1,
            days: days(12),
          },
        ],
      },
      {
        name: null,
        components: [
          {
            name: "Shop",
            link: null,
            icon: "/icons/shop.svg",
            state: "operational",
            uptime: 0.9995,
            days: days(90, { 89: { availability: 0.97, downMinutes: 40 } }),
          },
        ],
      },
    ],
    incidents: [],
    maintenance: [],
    ...overrides,
  };
}

describe("renderPage", () => {
  it("says all systems are operational when nothing is happening", () => {
    const page = renderPage(snapshot(), NOW);
    expect(page).toContain("All systems operational");
    expect(page).not.toContain("Happening now");
    expect(page).toContain("No incidents in the last 14 days.");
    // The site links to itself; "status" is this page, so it isn't part of the link.
    expect(page).toMatch(
      /<a class="brand-site" href="https:\/\/www\.example\.com\/">.*<\/a><span class="brand-sep" aria-hidden="true">\/<\/span><span class="brand-page">status<\/span>/,
    );
    expect(page).toContain('aria-label="GitHub profile"');
    expect(page).toContain('aria-label="LinkedIn profile"');
  });

  it("puts open incidents and maintenance in progress first, without the all-clear", () => {
    const page = renderPage(
      snapshot({
        incidents: [
          {
            component: 2,
            startedAt: "2026-11-28T11:43:00.000Z",
            resolvedAt: null,
            updates: [
              { status: "identified", message: "Rolling back.", at: "2026-11-28T11:58:00.000Z" },
              {
                status: "investigating",
                message: "Looking into it.",
                at: "2026-11-28T11:49:00.000Z",
              },
            ],
          },
        ],
        maintenance: [
          {
            title: "Moving to a new Worker",
            note: "Brief interruptions.",
            startsAt: "2026-11-28T11:45:00.000Z",
            endsAt: "2026-11-28T12:30:00.000Z",
            components: [1],
          },
          {
            title: "DNS provider change",
            note: null,
            startsAt: "2026-12-04T15:00:00.000Z",
            endsAt: "2026-12-04T16:00:00.000Z",
            components: [0, 1],
          },
          {
            title: "Already over",
            note: null,
            startsAt: "2026-11-28T09:00:00.000Z",
            endsAt: "2026-11-28T10:00:00.000Z",
            components: [0],
          },
        ],
      }),
      NOW,
    );
    expect(page).not.toContain("All systems operational");
    expect(page).toContain("Happening now");
    expect(page).toContain("ongoing for 25 min");
    expect(page.indexOf("Rolling back.")).toBeLessThan(page.indexOf("Looking into it."));
    expect(page).toContain("Maintenance in progress");
    expect(page).toContain("Planned maintenance");
    expect(page).toContain("Website and Docs");
    // Ended: listed with the past incidents, not as happening or planned.
    expect(page.indexOf("Already over")).toBeGreaterThan(page.indexOf("Past incidents"));
    // Times are in the page's zone until the script redoes them: 10:43 pm AEDT.
    expect(page).toMatch(/datetime="2026-11-28T11:43:00.000Z" data-t="time">10:43\s?pm</i);
  });

  it("lists resolved incidents, saying when nothing was written", () => {
    const page = renderPage(
      snapshot({
        incidents: [
          {
            component: 1,
            startedAt: "2026-11-20T09:11:00.000Z",
            resolvedAt: "2026-11-20T09:29:00.000Z",
            updates: [],
          },
          {
            component: 0,
            startedAt: "2026-11-01T09:11:00.000Z",
            resolvedAt: "2026-11-01T09:29:00.000Z",
            updates: [],
          },
        ],
      }),
      NOW,
    );
    expect(page).toContain('<details class="past">');
    expect(page).toContain("18 min");
    expect(page).toContain("No updates were posted.");
    // Older than 14 days: shown only in the bars.
    expect(page.match(/<details class="past">/g)).toHaveLength(1);
  });

  it("lists maintenance that ended in the last 14 days with past incidents, newest first", () => {
    const page = renderPage(
      snapshot({
        incidents: [
          {
            component: 1,
            startedAt: "2026-11-20T09:11:00.000Z",
            resolvedAt: "2026-11-20T09:29:00.000Z",
            updates: [],
          },
        ],
        maintenance: [
          {
            title: "Database upgrade",
            note: "Read-only for a while.",
            startsAt: "2026-11-25T07:20:00.000Z",
            endsAt: "2026-11-25T07:35:00.000Z",
            components: [0, 1],
          },
          {
            title: "Too long ago",
            note: null,
            startsAt: "2026-11-01T07:20:00.000Z",
            endsAt: "2026-11-01T07:35:00.000Z",
            components: [0],
          },
        ],
      }),
      NOW,
    );
    expect(page).toContain('<details class="past maint">');
    expect(page).toContain("Database upgrade");
    expect(page).toContain("15 min");
    expect(page).toContain("Website and Docs. Read-only for a while.");
    expect(page).not.toContain("Too long ago");
    expect(page).not.toContain("Planned maintenance");
    expect(page.indexOf("Database upgrade")).toBeLessThan(page.indexOf('<details class="past">'));
  });

  it("draws 90 bars for every service, padding new ones with no data", () => {
    const page = renderPage(snapshot(), NOW);
    const bars = page.match(/<span class="bar[ "]/g) ?? [];
    expect(bars).toHaveLength(270);
    expect(page).toContain("22 min down");
    expect(page).toContain("1h planned maintenance, not counted");
    expect(page.match(/class="bar none"/g)).toHaveLength(78);
  });

  it("marks today's bar as ongoing during an outage", () => {
    const outage = snapshot();
    const shop = outage.groups[1]?.components[0];
    if (shop !== undefined) shop.state = "outage";
    expect(renderPage(outage, NOW)).toContain('class="bar major ongoing"');
  });

  it("turns Last updated amber once the snapshot is stale", () => {
    const fresh = renderPage(snapshot(), NOW);
    expect(fresh).toContain('class="updated"');
    const stale = renderPage(
      snapshot({ generatedAt: new Date(NOW - 26 * 60_000).toISOString() }),
      NOW,
    );
    expect(stale).toContain('class="updated late"');
    expect(stale).toContain("26 minutes ago");
    expect(stale).not.toContain("hasn’t updated");
  });

  it("escapes every piece of text and links only web and email addresses", () => {
    const hostile = snapshot({
      page: { ...snapshot().page, title: '<script>alert("t")</script>' },
      incidents: [
        {
          component: 0,
          startedAt: "2026-11-28T11:43:00.000Z",
          resolvedAt: null,
          updates: [
            {
              status: "investigating",
              message:
                '<img src=x onerror=alert(1)> javascript:alert(2) see https://ok.example.com or help@example.com "quoted"',
              at: "2026-11-28T11:49:00.000Z",
            },
          ],
        },
      ],
    });
    const name = hostile.groups[0]?.components[0];
    if (name !== undefined) name.name = '"><svg onload=alert(3)>';
    const page = renderPage(hostile, NOW);
    expect(page).not.toContain("<script>alert");
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<svg onload");
    expect(page).toContain("&lt;script&gt;");
    expect(page).toContain('href="https://ok.example.com"');
    expect(page).toContain('href="mailto:help@example.com"');
    expect(page).not.toContain('href="javascript:');
  });

  it("has no inline script or style, so the strict security policy holds", () => {
    const page = renderPage(snapshot(), NOW);
    expect(page).not.toMatch(/\sstyle=/);
    expect(page).not.toMatch(/<script>(?!<\/script>)/);
    expect(page).not.toMatch(/\son[a-z]+=/i);
    expect(page).toContain('<script src="/assets/time.js" defer></script>');
  });

  it("names a service by its group when two share a name", () => {
    const shared = snapshot({
      incidents: [
        { component: 0, startedAt: "2026-11-28T11:43:00.000Z", resolvedAt: null, updates: [] },
      ],
    });
    const other = shared.groups[1]?.components[0];
    if (other !== undefined) other.name = "Website";
    expect(renderPage(shared, NOW)).toContain("Website (example.com)");
  });

  it("says so when there's no snapshot yet", () => {
    const page = renderPage(null, NOW);
    expect(page).toContain("Status isn’t available yet");
    expect(page).toContain("<title>Status</title>");
  });
});

describe("percent", () => {
  it("cuts down rather than rounding up", () => {
    expect(percent(1)).toBe("100%");
    expect(percent(0.99999)).toBe("99.99%");
    expect(percent(0.98765)).toBe("98.76%");
  });
});

describe("escapeHtml", () => {
  it("escapes markup and quotes", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("handle", () => {
  function kv(value: unknown): KVNamespace {
    return {
      get: () => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value)),
    } as unknown as KVNamespace;
  }

  it("serves the page with strict security headers and a minute's caching", async () => {
    const response = await handle(
      new Request("https://status.example.com/"),
      { SNAPSHOT: kv(snapshot()) },
      NOW,
    );
    expect(response.status).toBe(200);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=63072000");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(await response.text()).toContain("All systems operational");
  });

  it("shows the unavailable page, briefly cached, without a readable snapshot", async () => {
    for (const value of [null, { version: 2 }, new Error("KV down")]) {
      const response = await handle(
        new Request("https://status.example.com/"),
        { SNAPSHOT: kv(value) },
        NOW,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=10");
      expect(await response.text()).toContain("Status isn’t available yet");
    }
  });

  it("refuses other methods and answers other paths with a 404", async () => {
    const post = await handle(
      new Request("https://status.example.com/", { method: "POST" }),
      { SNAPSHOT: kv(null) },
      NOW,
    );
    expect(post.status).toBe(405);
    expect(post.headers.get("Allow")).toBe("GET, HEAD");
    const missing = await handle(
      new Request("https://status.example.com/admin"),
      { SNAPSHOT: kv(null) },
      NOW,
    );
    expect(missing.status).toBe(404);
  });

  it("accepts only a snapshot it can render", () => {
    expect(readable(snapshot())).not.toBeNull();
    expect(readable({ ...snapshot(), version: 2 })).toBeNull();
    expect(readable("text")).toBeNull();
    expect(readable({ ...snapshot(), page: null })).toBeNull();
  });

  it("shows the unavailable page, not an error, for a snapshot it can't render", async () => {
    const broken = { ...snapshot(), groups: [null] };
    const response = await handle(
      new Request("https://status.example.com/"),
      { SNAPSHOT: kv(broken) },
      NOW,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=10");
    expect(await response.text()).toContain("Status isn’t available yet");
  });

  it("gives times in UTC when the page's time zone isn't known here", async () => {
    const page = { ...snapshot().page, timeZone: "Mars/Olympus_Mons" };
    const response = await handle(
      new Request("https://status.example.com/"),
      { SNAPSHOT: kv(snapshot({ page })) },
      NOW,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Times are in UTC.");
  });
});
