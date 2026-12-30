import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { DomainView } from "../../shared/api";
import type { Domain, Monitor, Project } from "../../shared/topology";
import { domainAttachments, domainItems, domainViews, hostDomain, rdapHosts } from "./domains";

const db = env.DB;
const NOW = Date.parse("2026-12-07T06:00:00Z");
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();

const DOMAINS: Domain[] = [
  { name: "example.com", renews: null, hosts: ["www.example.com"] },
  {
    name: "example.com.au",
    renews: "2028-11-05",
    hosts: ["example.com.au", "shop.example.com.au"],
  },
  { name: "example.net", renews: null, hosts: [] },
];

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM domains"),
    db.prepare("DELETE FROM domain_events"),
    db.prepare("DELETE FROM system_state WHERE key = 'domains_connector'"),
    db
      .prepare(
        `INSERT INTO domains (name, name_servers, dnssec, hosts, expires_at, registrar, statuses, dns_since, rdap_since, updated_at)
         VALUES (?, ?, 'signed', ?, ?, 'Registrar Ltd', '["client transfer prohibited"]', ?, ?, ?),
                (?, ?, 'broken', ?, NULL, NULL, '[]', ?, ?, ?)`,
      )
      .bind(
        "example.com",
        '["a.ns.example.org","b.ns.example.org"]',
        '[{"host":"www.example.com","resolves":true}]',
        "2027-08-13T04:00:00.000Z",
        at(400),
        at(400),
        at(400),
        "example.com.au",
        '["a.ns.example.org"]',
        '[{"host":"example.com.au","resolves":false}]',
        at(400),
        at(400),
        at(400),
      ),
    db
      .prepare(
        `INSERT INTO domain_events (domain, at, kind, before, after) VALUES
           ('example.com.au', ?, 'name_servers', '["old.example.org"]', '["a.ns.example.org"]'),
           ('example.com.au', ?, 'name_servers', '["older.example.org"]', '["old.example.org"]')`,
      )
      .bind(at(48), at(300)),
    db
      .prepare(
        "INSERT INTO system_state (key, value, updated_at) VALUES ('domains_connector', ?, ?)",
      )
      .bind(
        JSON.stringify({
          domains: [
            {
              name: "example.com",
              hosts: ["www.example.com"],
              dns: { attemptedAt: at(2), readAt: at(2), problem: null },
              rdap: {
                attemptedAt: at(5),
                readAt: at(5),
                problem: null,
                server: "rdap.example.org",
              },
            },
            {
              name: "example.com.au",
              hosts: ["example.com.au"],
              dns: { attemptedAt: at(1), readAt: at(13), problem: "DNS read failed · HTTP 503" },
              rdap: {
                attemptedAt: at(20),
                readAt: at(20),
                problem: null,
                server: "rdap.example.au",
              },
            },
          ],
        }),
        at(1),
      ),
  ]);
});

describe("domainViews", () => {
  it("joins each listed domain's reads, its latest name-server change and where its expiry came from", async () => {
    const views = await domainViews(db, DOMAINS, NOW);
    expect(views[0]).toEqual({
      name: "example.com",
      hosts: [{ host: "www.example.com", resolves: true }],
      nameServers: ["a.ns.example.org", "b.ns.example.org"],
      nameServersSince: at(400),
      nameServersChangedAt: null,
      dnssec: "signed",
      expires: { at: "2027-08-13T04:00:00.000Z", source: "registry" },
      registrar: "Registrar Ltd",
      statuses: ["client transfer prohibited"],
      dns: { readAt: at(2), attemptedAt: at(2), problem: null, stale: false },
      registration: {
        readAt: at(5),
        attemptedAt: at(5),
        problem: null,
        stale: false,
        server: "rdap.example.org",
      },
    });
    expect(views[1]).toMatchObject({
      // A host added since the last read has no answer yet.
      hosts: [
        { host: "example.com.au", resolves: false },
        { host: "shop.example.com.au", resolves: null },
      ],
      nameServersChangedAt: at(48),
      dnssec: "broken",
      expires: { at: "2028-11-05T00:00:00.000Z", source: "declared" },
      dns: {
        readAt: at(13),
        // The last try failed; the read before it stands.
        attemptedAt: at(1),
        problem: "DNS read failed · HTTP 503",
        stale: true,
      },
      registration: { stale: false, server: "rdap.example.au" },
    });
    expect(views[2]).toMatchObject({
      nameServers: null,
      dnssec: null,
      expires: null,
      dns: { readAt: null, stale: true },
      registration: { readAt: null, stale: true, server: null },
    });
    expect(rdapHosts(views)).toEqual(["rdap.example.org", "rdap.example.au"]);
  });

  it("reads nothing when no domain is listed", async () => {
    expect(await domainViews(db, [], NOW)).toEqual([]);
  });
});

const DAY = 24 * HOUR;

function view(name: string, overrides: Partial<DomainView> = {}): DomainView {
  return {
    name,
    hosts: [],
    nameServers: ["ns1.example.net", "ns2.example.net"],
    nameServersSince: at(400 * 24),
    nameServersChangedAt: null,
    dnssec: "signed",
    expires: { at: new Date(NOW + 400 * DAY).toISOString(), source: "registry" },
    registrar: null,
    statuses: [],
    dns: { readAt: at(1), attemptedAt: at(1), problem: null, stale: false },
    registration: { readAt: at(1), attemptedAt: at(1), problem: null, stale: false, server: null },
    ...overrides,
  };
}

const RENEWS_SOON = new Date(NOW + 9 * DAY).toISOString();
const VIEWS: DomainView[] = [
  view("example.com", {
    hosts: [
      { host: "www.example.com", resolves: true },
      { host: "api.example.com", resolves: false },
    ],
    expires: { at: RENEWS_SOON, source: "registry" },
    nameServersChangedAt: at(48),
  }),
  view("example.org", { hosts: [{ host: "example.org", resolves: true }] }),
];

function monitor(id: string, url: string, enabled = true): Monitor {
  return {
    id,
    label: id,
    project: "site",
    url,
    public: null,
    enabled,
    method: "GET",
    intervalSeconds: 60,
    timeoutMs: 10_000,
    assertion: { type: "status" },
    incidentPolicy: { failuresToOpen: 2, successesToRecover: 2 },
  };
}

describe("hostDomain", () => {
  it("finds the listed domain a monitored host is on, with its answer and warnings", () => {
    expect(hostDomain(VIEWS, "https://API.example.com/health", NOW)).toMatchObject({
      name: "example.com",
      host: "api.example.com",
      resolves: false,
      warnings: [
        { kind: "expiring", at: RENEWS_SOON, source: "registry" },
        { kind: "name-servers", at: at(48) },
      ],
    });
    expect(hostDomain(VIEWS, "https://example.org/", NOW)).toMatchObject({
      host: "example.org",
      resolves: true,
      warnings: [],
    });
  });

  it("is null for a host on no listed domain, or an address that doesn't parse", () => {
    expect(hostDomain(VIEWS, "https://notexample.com/", NOW)).toBeNull();
    expect(hostDomain(VIEWS, "not a url", NOW)).toBeNull();
    expect(hostDomain([], "https://www.example.com/", NOW)).toBeNull();
  });
});

describe("domainAttachments", () => {
  const endpoint = { id: "site-endpoint", kind: "endpoint" as const, label: "www", monitor: "www" };

  it("gives an endpoint a row for each of its domain's warnings", () => {
    expect(
      domainAttachments(endpoint, monitor("www", "https://www.example.com/"), VIEWS, NOW),
    ).toEqual([
      {
        kind: "domain",
        id: "site-endpoint:domain:expiring",
        domain: "example.com",
        warning: { kind: "expiring", at: RENEWS_SOON, source: "registry" },
      },
      {
        kind: "domain",
        id: "site-endpoint:domain:name-servers",
        domain: "example.com",
        warning: { kind: "name-servers", at: at(48) },
      },
    ]);
  });

  it("gives none when nothing needs attention, the monitor is off, or it has none", () => {
    expect(domainAttachments(endpoint, monitor("www", "https://example.org/"), VIEWS, NOW)).toEqual(
      [],
    );
    expect(
      domainAttachments(endpoint, monitor("www", "https://www.example.com/", false), VIEWS, NOW),
    ).toEqual([]);
    expect(domainAttachments(endpoint, undefined, VIEWS, NOW)).toEqual([]);
  });
});

describe("domainItems", () => {
  const project: Project = {
    id: "site",
    label: "Site",
    repository: "acme/site",
    icon: null,
    nodes: [
      { id: "off-endpoint", kind: "endpoint", label: "old", monitor: "old" },
      { id: "www-endpoint", kind: "endpoint", label: "www", monitor: "www" },
      { id: "api-endpoint", kind: "endpoint", label: "api", monitor: "api" },
      { id: "org-endpoint", kind: "endpoint", label: "org", monitor: "org" },
    ],
    edges: [],
  };
  const monitors = new Map(
    [
      monitor("old", "https://old.example.com/", false),
      monitor("www", "https://www.example.com/"),
      monitor("api", "https://api.example.com/"),
      monitor("org", "https://example.org/"),
    ].map((entry) => [entry.id, entry]),
  );

  it("gives one item per domain and warning, for the first enabled endpoint on it", () => {
    expect(domainItems(project, monitors, VIEWS, NOW)).toEqual([
      {
        kind: "domain-warning",
        node: "www-endpoint",
        monitor: "www",
        domain: "example.com",
        warning: { kind: "expiring", at: RENEWS_SOON, source: "registry" },
      },
      {
        kind: "domain-warning",
        node: "www-endpoint",
        monitor: "www",
        domain: "example.com",
        warning: { kind: "name-servers", at: at(48) },
      },
    ]);
  });

  it("gives none when no domain is listed", () => {
    expect(domainItems(project, monitors, [], NOW)).toEqual([]);
  });
});

describe("GET /api/domains", () => {
  it("lists each domain the topology lists, as last read", async () => {
    const response = await exports.default.fetch("http://localhost/api/domains");
    expect(response.status).toBe(200);
    const domains = await response.json<DomainView[]>();
    expect(domains.map((domain) => domain.name)).toEqual(["example.com"]);
    expect(domains[0]?.expires).toEqual({ at: "2027-08-13T04:00:00.000Z", source: "registry" });
  });
});
