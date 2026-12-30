import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Domain } from "../../../shared/topology";
import { readDomains as readStored, readLatestNameServerChanges } from "../../db/domains";
import { readDomains } from "./read";
import { mapRegistration, rdapServer } from "./rdap";
import { readDomainsState } from "./state";

const db = env.DB;
const NOW = Date.parse("2026-12-07T06:00:00Z");
const HOUR = 3_600_000;

const DOMAINS: Domain[] = [
  { name: "example.com.au", renews: "2028-11-05", hosts: ["example.com.au", "www.example.com.au"] },
];

const BOOTSTRAP = {
  services: [
    [["au"], ["http://rdap.example/insecure/", "https://rdap.registry.example/rdap"]],
    [["com", "net"], ["https://rdap.other.example/v1/"]],
  ],
};

/** An RDAP answer as the .au registry gives one: no expiry event. */
const AU_DOMAIN = {
  objectClassName: "domain",
  ldhName: "example.com.au",
  status: ["server renew prohibited", "Client Hold"],
  events: [{ eventAction: "last changed", eventDate: "2026-08-16T00:56:51.902Z" }],
  entities: [
    { roles: ["registrant"], vcardArray: ["vcard", [["fn", {}, "text", "Someone Private"]]] },
    { roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]] },
  ],
};

interface Call {
  url: URL;
  init: RequestInit;
}

interface Answers {
  nameServers?: string[];
  /** The NS answer's response code: 0, or 2 for SERVFAIL, which `cd=1` then answers. */
  status?: number;
  authenticated?: boolean;
  /** Hosts with no address. */
  missing?: string[];
  dohStatus?: number;
  rdapStatus?: number;
  rdap?: unknown;
}

function fake(answers: Answers = {}) {
  const calls: Call[] = [];
  const fetcher = (url: URL, init: RequestInit) => {
    calls.push({ url, init });
    if (url.hostname === "cloudflare-dns.com") {
      if (answers.dohStatus !== undefined)
        return Promise.resolve(new Response(null, { status: answers.dohStatus }));
      const name = url.searchParams.get("name") ?? "";
      const type = url.searchParams.get("type");
      const unchecked = url.searchParams.get("cd") === "1";
      if (type === "NS") {
        const status = answers.status ?? 0;
        if (status === 2 && !unchecked) return Promise.resolve(Response.json({ Status: 2 }));
        return Promise.resolve(
          Response.json({
            Status: 0,
            AD: answers.authenticated ?? true,
            Answer: (answers.nameServers ?? ["b.ns.example.net.", "A.NS.example.net."]).map(
              (data) => ({ name, type: 2, TTL: 300, data }),
            ),
          }),
        );
      }
      const missing = answers.missing?.includes(name) ?? false;
      return Promise.resolve(
        Response.json({
          Status: 0,
          AD: true,
          Answer: missing || type !== "A" ? [] : [{ name, type: 1, TTL: 60, data: "192.0.2.1" }],
        }),
      );
    }
    if (url.hostname === "data.iana.org") return Promise.resolve(Response.json(BOOTSTRAP));
    if (answers.rdapStatus !== undefined)
      return Promise.resolve(new Response(null, { status: answers.rdapStatus }));
    return Promise.resolve(Response.json(answers.rdap ?? AU_DOMAIN));
  };
  return { calls, fetcher };
}

const hostsOf = (calls: Call[]) => calls.map((call) => call.url.hostname);

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM domains"),
    db.prepare("DELETE FROM domain_events"),
    db.prepare("DELETE FROM system_state WHERE key = 'domains_connector'"),
  ]);
});

describe("readDomains", () => {
  it("reads DNS from DoH and registration through IANA's bootstrap, with GETs and no credentials", async () => {
    const { calls, fetcher } = fake();
    expect(await readDomains(db, fetcher, DOMAINS, NOW)).toEqual({
      domains: 1,
      dnsAsked: 1,
      dnsRead: 1,
      rdapAsked: 1,
      rdapRead: 1,
    });
    expect(calls.map((call) => call.url.toString())).toEqual([
      "https://cloudflare-dns.com/dns-query?name=example.com.au&type=NS",
      "https://cloudflare-dns.com/dns-query?name=example.com.au&type=A",
      "https://cloudflare-dns.com/dns-query?name=www.example.com.au&type=A",
      "https://data.iana.org/rdap/dns.json",
      "https://rdap.registry.example/rdap/domain/example.com.au",
    ]);
    for (const call of calls) {
      expect(call.init.method).toBe("GET");
      expect(call.init.redirect).toBe("manual");
      expect(new Headers(call.init.headers).get("authorization")).toBeNull();
    }
    const [stored] = await readStored(db);
    expect(stored).toEqual({
      name: "example.com.au",
      dns: {
        nameServers: ["a.ns.example.net", "b.ns.example.net"],
        dnssec: "signed",
        hosts: [
          { host: "example.com.au", resolves: true },
          { host: "www.example.com.au", resolves: true },
        ],
        since: "2026-12-07T06:00:00.000Z",
        dnssecSince: "2026-12-07T06:00:00.000Z",
      },
      registration: {
        expiresAt: null,
        registrar: "Example Registrar",
        statuses: ["server renew prohibited", "client hold"],
        since: "2026-12-07T06:00:00.000Z",
      },
      updatedAt: "2026-12-07T06:00:00.000Z",
    });
    expect(await readDomainsState(db)).toEqual({
      domains: [
        {
          name: "example.com.au",
          hosts: ["example.com.au", "www.example.com.au"],
          dns: {
            attemptedAt: "2026-12-07T06:00:00.000Z",
            readAt: "2026-12-07T06:00:00.000Z",
            problem: null,
          },
          rdap: {
            attemptedAt: "2026-12-07T06:00:00.000Z",
            readAt: "2026-12-07T06:00:00.000Z",
            problem: null,
            server: "rdap.registry.example",
          },
        },
      ],
    });
    expect(await readLatestNameServerChanges(db)).toEqual(new Map());
  });

  it("asks nothing until DNS is due after 6 hours and registration after a day", async () => {
    await readDomains(db, fake().fetcher, DOMAINS, NOW);
    const early = fake();
    expect(await readDomains(db, early.fetcher, DOMAINS, NOW + 5 * HOUR)).toMatchObject({
      dnsAsked: 0,
      rdapAsked: 0,
    });
    expect(early.calls).toEqual([]);

    const dns = fake();
    await readDomains(db, dns.fetcher, DOMAINS, NOW + 6 * HOUR);
    expect(new Set(hostsOf(dns.calls))).toEqual(new Set(["cloudflare-dns.com"]));

    const daily = fake();
    await readDomains(db, daily.fetcher, DOMAINS, NOW + 24 * HOUR);
    expect(new Set(hostsOf(daily.calls))).toEqual(
      new Set(["cloudflare-dns.com", "data.iana.org", "rdap.registry.example"]),
    );
  });

  it("changes the row only when an answer does, and records a name-server change", async () => {
    await readDomains(db, fake().fetcher, DOMAINS, NOW);
    await readDomains(db, fake().fetcher, DOMAINS, NOW + 6 * HOUR);
    expect((await readStored(db))[0]?.updatedAt).toBe("2026-12-07T06:00:00.000Z");

    await readDomains(
      db,
      fake({ nameServers: ["c.ns.example.org.", "d.ns.example.org."] }).fetcher,
      DOMAINS,
      NOW + 12 * HOUR,
    );
    const [stored] = await readStored(db);
    expect(stored?.dns).toMatchObject({
      nameServers: ["c.ns.example.org", "d.ns.example.org"],
      since: "2026-12-07T06:00:00.000Z",
    });
    expect(stored?.updatedAt).toBe("2026-12-07T18:00:00.000Z");
    expect(await readLatestNameServerChanges(db)).toEqual(
      new Map([
        [
          "example.com.au",
          {
            domain: "example.com.au",
            at: "2026-12-07T18:00:00.000Z",
            before: ["a.ns.example.net", "b.ns.example.net"],
            after: ["c.ns.example.org", "d.ns.example.org"],
          },
        ],
      ]),
    );
  });

  it("tells unsigned from broken DNSSEC, and still asks whether hosts resolve when it's broken", async () => {
    await readDomains(db, fake({ authenticated: false }).fetcher, DOMAINS, NOW);
    expect((await readStored(db))[0]?.dns?.dnssec).toBe("unsigned");

    const broken = fake({ status: 2, missing: ["www.example.com.au"] });
    await readDomains(db, broken.fetcher, DOMAINS, NOW + 6 * HOUR);
    expect((await readStored(db))[0]?.dns).toMatchObject({
      dnssec: "broken",
      hosts: [
        { host: "example.com.au", resolves: true },
        { host: "www.example.com.au", resolves: false },
      ],
      // Its DNSSEC state changed, so it's dated from this read; a host's answer changing later
      // leaves that date.
      dnssecSince: "2026-12-07T12:00:00.000Z",
    });
    await readDomains(db, fake({ status: 2 }).fetcher, DOMAINS, NOW + 12 * HOUR);
    expect((await readStored(db))[0]?.dns?.dnssecSince).toBe("2026-12-07T12:00:00.000Z");
    const hostQueries = broken.calls.filter((call) => call.url.searchParams.get("type") !== "NS");
    expect(hostQueries.every((call) => call.url.searchParams.get("cd") === "1")).toBe(true);
    // A host with no A record is asked for AAAA too.
    expect(
      hostQueries
        .filter((call) => call.url.searchParams.get("name") === "www.example.com.au")
        .map((call) => call.url.searchParams.get("type")),
    ).toEqual(["A", "AAAA"]);
  });

  it("keeps the last answers when a source fails, and tries again after an hour", async () => {
    await readDomains(db, fake().fetcher, DOMAINS, NOW);
    await readDomains(
      db,
      fake({ dohStatus: 503, rdapStatus: 404 }).fetcher,
      DOMAINS,
      NOW + 24 * HOUR,
    );
    expect((await readStored(db))[0]?.dns?.nameServers).toEqual([
      "a.ns.example.net",
      "b.ns.example.net",
    ]);
    const [entry] = (await readDomainsState(db)).domains;
    expect(entry?.dns).toEqual({
      attemptedAt: "2026-12-08T06:00:00.000Z",
      readAt: "2026-12-07T06:00:00.000Z",
      problem: "DNS read failed · HTTP 503",
    });
    expect(entry?.rdap).toMatchObject({
      readAt: "2026-12-07T06:00:00.000Z",
      problem: "Not found at the registry",
      server: "rdap.registry.example",
    });

    const soon = fake();
    await readDomains(db, soon.fetcher, DOMAINS, NOW + 24 * HOUR + 30 * 60_000);
    expect(soon.calls).toEqual([]);
    const retry = fake();
    expect(await readDomains(db, retry.fetcher, DOMAINS, NOW + 25 * HOUR)).toMatchObject({
      dnsRead: 1,
      rdapRead: 1,
    });
  });

  it("reads DNS again as soon as the monitored hosts change, and forgets a domain no longer listed", async () => {
    await readDomains(db, fake().fetcher, DOMAINS, NOW);
    const changed = fake();
    const withShop: Domain[] = [
      { name: "example.com.au", renews: null, hosts: ["example.com.au", "shop.example.com.au"] },
      { name: "example.net", renews: null, hosts: [] },
    ];
    expect(await readDomains(db, changed.fetcher, withShop, NOW + HOUR)).toMatchObject({
      dnsAsked: 2,
      rdapAsked: 1,
    });
    expect((await readStored(db)).map((domain) => domain.name)).toEqual([
      "example.com.au",
      "example.net",
    ]);

    await readDomains(db, fake().fetcher, withShop.slice(1), NOW + 2 * HOUR);
    expect((await readStored(db)).map((domain) => domain.name)).toEqual(["example.net"]);
    expect((await readDomainsState(db)).domains.map((domain) => domain.name)).toEqual([
      "example.net",
    ]);
  });

  it("says so when no registry answers for a domain, or DNS doesn't know it", async () => {
    const nowhere: Domain[] = [{ name: "example.zz", renews: null, hosts: [] }];
    const fetcher = (url: URL, init: RequestInit) =>
      url.hostname === "cloudflare-dns.com"
        ? Promise.resolve(Response.json({ Status: 3 }))
        : fake().fetcher(url, init);
    await readDomains(db, fetcher, nowhere, NOW);
    expect((await readDomainsState(db)).domains[0]).toMatchObject({
      dns: { readAt: null, problem: "Not found in DNS" },
      rdap: { readAt: null, problem: "No registry answers for it", server: null },
    });
    expect(await readStored(db)).toEqual([]);
  });
});

describe("rdapServer", () => {
  it("takes the longest listed suffix and its HTTPS address", () => {
    const bootstrap = {
      services: [
        [["au"], ["https://rdap.au.example/"]],
        [["com.au"], ["http://plain.example/", "https://rdap.com-au.example/v1"]],
      ],
    };
    expect(rdapServer(bootstrap, "example.com.au")?.toString()).toBe(
      "https://rdap.com-au.example/v1/",
    );
    expect(rdapServer(bootstrap, "example.net.au")?.toString()).toBe("https://rdap.au.example/");
    expect(rdapServer(bootstrap, "example.org")).toBeNull();
    expect(rdapServer({ services: "nope" }, "example.au")).toBeNull();
  });
});

describe("mapRegistration", () => {
  it("keeps the published expiry, the registrar and status codes, never contacts", () => {
    const record = mapRegistration({
      status: ["client transfer prohibited"],
      events: [
        { eventAction: "registration", eventDate: "1995-08-14T04:00:00Z" },
        { eventAction: "expiration", eventDate: "2027-08-13T04:00:00Z" },
      ],
      entities: [
        { roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Registrar Ltd"]]] },
      ],
    });
    expect(record).toEqual({
      expiresAt: "2027-08-13T04:00:00.000Z",
      registrar: "Registrar Ltd",
      statuses: ["client transfer prohibited"],
    });
    expect(mapRegistration(AU_DOMAIN).registrar).toBe("Example Registrar");
    expect(JSON.stringify(mapRegistration(AU_DOMAIN))).not.toContain("Someone Private");
  });
});
