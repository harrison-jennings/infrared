import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { SNAPSHOT_KEY, type PublicSnapshot } from "../../shared/status";
import type { CompiledTopology } from "../../shared/topology";
import { insertUpdate } from "../db/incident-updates";
import { runCycle, toRunId } from "../monitor/cycle";
import { fakeDependencies, htmlMonitor } from "../test/fixtures";
import { HISTORY_KEY, publishSnapshot } from "./publish";

const listedMonitor = htmlMonitor({
  id: "status-listed",
  project: "status-project",
  url: "https://listed.example.com/",
  public: { name: "Website", group: null, link: "https://listed.example.com/" },
});
const hidden = htmlMonitor({
  id: "status-hidden",
  project: "status-project",
  url: "https://hidden.example.com/",
});

const topology: CompiledTopology = {
  version: 1,
  hash: "sha256-test",
  maxEnabledMonitors: 12,
  dailyAlertEmailCap: 100,
  alertEmail: { timeZone: "UTC" },
  providers: [],
  privacy: "full",
  cloudflare: { workersDev: null, accountId: null },
  reporters: [],
  heartbeats: [],
  domains: [],
  statusPage: {
    title: "example.com",
    link: "https://www.example.com/",
    icon: null,
    timeZone: "Australia/Sydney",
    profiles: [],
  },
  projects: [
    {
      id: "status-project",
      label: "Example",
      repository: "example/site",
      icon: "/icons/example.svg",
      nodes: [],
      edges: [],
    },
  ],
  monitors: [listedMonitor, hidden],
};

const START = Date.UTC(2026, 10, 28, 1, 0);
const NOW = START + 3 * 60_000;
const incidentId = `${listedMonitor.id}-20261128T0101Z`;

beforeAll(async () => {
  const { deps } = fakeDependencies({
    [listedMonitor.url]: () => new Response("down", { status: 503 }),
    [hidden.url]: () => new Response("down", { status: 503 }),
  });
  for (const minute of [0, 1]) {
    await runCycle(env.DB, [listedMonitor, hidden], toRunId(START + minute * 60_000), deps);
  }
  await env.DB.batch([
    insertUpdate(env.DB, incidentId, {
      id: "publish-update",
      kind: "update",
      status: "investigating",
      message: "We’re looking into it.",
      createdAt: new Date(START + 2 * 60_000).toISOString(),
      editedAt: null,
    }),
    insertUpdate(env.DB, incidentId, {
      id: "publish-note",
      kind: "note",
      status: null,
      message: "PRIVATE: the deploy at 1:00 broke it",
      createdAt: new Date(START + 150_000).toISOString(),
      editedAt: null,
    }),
  ]);
});

describe("publishSnapshot", () => {
  it("writes the listed monitors' public state, updates and history to KV", async () => {
    expect(await publishSnapshot(env.DB, env.STATUS_KV, topology, NOW)).toBe("published");
    const snapshot = await env.STATUS_KV.get<PublicSnapshot>(SNAPSHOT_KEY, "json");
    expect(snapshot?.page.title).toBe("example.com");
    expect(snapshot?.groups).toHaveLength(1);
    const component = snapshot?.groups[0]?.components[0];
    expect(component).toMatchObject({
      name: "Website",
      link: "https://listed.example.com/",
      icon: "/icons/example.svg",
      state: "outage",
    });
    expect(component?.days.length).toBeGreaterThan(0);
    expect(component?.days.at(-1)?.date).toBe("2026-11-28");
    expect(snapshot?.incidents).toEqual([
      {
        component: 0,
        startedAt: expect.any(String) as string,
        resolvedAt: null,
        updates: [
          {
            status: "investigating",
            message: "We’re looking into it.",
            at: new Date(START + 2 * 60_000).toISOString(),
          },
        ],
      },
    ]);
    const text = JSON.stringify(snapshot);
    for (const secret of [
      "PRIVATE",
      "status-hidden",
      "status-listed",
      "hidden.example.com",
      "unexpected_status",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("reuses the daily history for 15 minutes, then rebuilds it", async () => {
    await publishSnapshot(env.DB, env.STATUS_KV, topology, NOW);
    const first = await env.STATUS_KV.get<{ builtAt: string }>(HISTORY_KEY, "json");
    await publishSnapshot(env.DB, env.STATUS_KV, topology, NOW + 5 * 60_000);
    const reused = await env.STATUS_KV.get<{ builtAt: string }>(HISTORY_KEY, "json");
    expect(reused?.builtAt).toBe(first?.builtAt);
    await publishSnapshot(env.DB, env.STATUS_KV, topology, NOW + 16 * 60_000);
    const rebuilt = await env.STATUS_KV.get<{ builtAt: string }>(HISTORY_KEY, "json");
    expect(rebuilt?.builtAt).not.toBe(first?.builtAt);
  });

  it("keeps maintenance that ended in the last 14 days, and doesn't count it as in progress", async () => {
    const window = (id: string, title: string, startsAt: number, endsAt: number) => [
      env.DB.prepare(
        `INSERT INTO maintenance_windows (id, title, starts_at, ends_at, planned_ends_at,
           created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        title,
        new Date(startsAt).toISOString(),
        new Date(endsAt).toISOString(),
        new Date(endsAt).toISOString(),
        new Date(startsAt).toISOString(),
        new Date(startsAt).toISOString(),
      ),
      env.DB.prepare(
        "INSERT INTO maintenance_window_monitors (window_id, monitor_id) VALUES (?, ?)",
      ).bind(id, listedMonitor.id),
    ];
    const day = 86_400_000;
    await env.DB.batch([
      ...window("publish-recent", "Recent work", NOW - 3 * day, NOW - 3 * day + 900_000),
      ...window("publish-old", "Old work", NOW - 20 * day, NOW - 20 * day + 900_000),
    ]);
    await publishSnapshot(env.DB, env.STATUS_KV, topology, NOW);
    const snapshot = await env.STATUS_KV.get<PublicSnapshot>(SNAPSHOT_KEY, "json");
    expect(snapshot?.maintenance.map((entry) => entry.title)).toEqual(["Recent work"]);
    expect(snapshot?.groups[0]?.components[0]?.state).toBe("outage");
  });

  it("does nothing without a status page or a KV binding", async () => {
    expect(
      await publishSnapshot(env.DB, env.STATUS_KV, { ...topology, statusPage: null }, NOW),
    ).toBe("skipped");
    expect(await publishSnapshot(env.DB, undefined, topology, NOW)).toBe("skipped");
  });

  it("reports a failed write without throwing", async () => {
    const broken = {
      get: () => Promise.resolve(null),
      put: () => Promise.reject(new Error("KV unavailable")),
    } as unknown as KVNamespace;
    expect(await publishSnapshot(env.DB, broken, topology, NOW)).toBe("failed");
  });
});
