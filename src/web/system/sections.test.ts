import { describe, expect, it } from "vitest";
import type {
  CertificateView,
  ConnectorStatusView,
  ConnectorView,
  DomainView,
  ProviderFeedView,
  SystemResponse,
  UsageMeasure,
} from "../../shared/api";
import { CONNECTORS, type ConnectorId } from "../../shared/connectors";
import { sectionOf, sectionTones, sources, worstUsage } from "./sections";

const NOW = Date.parse("2026-12-07T06:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const connector = (id: ConnectorId, view: Partial<ConnectorView> = {}): ConnectorView => ({
  ...CONNECTORS[id],
  hosts: [],
  status: null,
  cloudflare: null,
  listings: null,
  certificates: null,
  ...view,
});

const feed = (view: Partial<ProviderFeedView>): ProviderFeedView => ({
  provider: "github",
  name: "GitHub",
  host: "www.githubstatus.com",
  connector: "statuspage",
  lastReadAt: ago(2),
  fresh: true,
  failures: 0,
  problem: null,
  httpStatus: null,
  ...view,
});

const domain = (view: Partial<DomainView>): DomainView => ({
  name: "example.com",
  hosts: [],
  nameServers: ["a.ns.example.org"],
  nameServersSince: ago(60 * 24 * 30),
  nameServersChangedAt: null,
  dnssec: "signed",
  expires: null,
  registrar: null,
  statuses: [],
  dns: { readAt: ago(120), attemptedAt: ago(120), problem: null, stale: false },
  registration: {
    readAt: ago(300),
    attemptedAt: ago(300),
    problem: null,
    stale: false,
    server: "rdap.verisign.com",
  },
  ...view,
});

const host = (view: Partial<CertificateView>): CertificateView => ({
  host: "www.example.com",
  certificate: {
    notBefore: ago(60 * 24 * 20),
    notAfter: new Date(NOW + 70 * 86_400_000).toISOString(),
    issuer: "Google Trust Services",
    issuerDn: null,
    names: ["www.example.com"],
  },
  found: true,
  read: { readAt: ago(180), attemptedAt: ago(180), problem: null, stale: false },
  warning: null,
  ...view,
});

const certificates = (hosts: CertificateView[], pausedUntil: string | null = null) =>
  connector("certificates", { certificates: { key: "off", pausedUntil, hosts } });

const measure = (status: UsageMeasure["status"] = "on_track"): UsageMeasure => ({
  used: 10,
  projected: 100,
  limit: 1000,
  basis: "topology",
  status,
});

const usage = (overrides: Partial<SystemResponse["usage"]> = {}): SystemResponse["usage"] => ({
  day: "2026-12-07",
  since: "2026-12-07T00:00:00Z",
  cycles: 360,
  expectedCycles: 360,
  checks: 720,
  workflowSteps: measure(),
  requests: measure(),
  d1RowsWritten: measure(),
  d1RowsRead: measure(),
  alertEmails: { ...measure(), basis: "cap" },
  ...overrides,
});

/** Only what the Sources and the tabs read; the rest of the response doesn't matter here. */
const system = (overrides: Partial<SystemResponse>): SystemResponse =>
  ({
    connectors: [],
    domains: [],
    providers: { dependencies: [], feeds: [], readIntervalMinutes: 5 },
    alerts: { status: "ready" },
    usage: usage(),
    ...overrides,
  }) as SystemResponse;

const githubStatus: ConnectorStatusView = {
  app: "on",
  webhook: "on",
  problem: null,
  attemptedAt: ago(4),
  lastReadAt: ago(4),
  lastWebhookAt: ago(38),
  repositories: [
    { repository: "example-org/website", problem: null },
    { repository: "example-org/inkwell", problem: null },
  ],
};

const github = connector("github", { status: githubStatus });

describe("sectionOf", () => {
  it("names the Overview at /system, each other section by its address, and nothing else", () => {
    expect(sectionOf(undefined)).toBe("overview");
    expect(sectionOf("sources")).toBe("sources");
    expect(sectionOf("usage")).toBe("usage");
    expect(sectionOf("overview")).toBeNull();
    expect(sectionOf("domains")).toBeNull();
  });
});

describe("sources", () => {
  it("sums up each connector in a line, in a fixed order when all is well", () => {
    const list = sources(
      system({
        connectors: [connector("statuspage"), connector("domains"), github],
        domains: [domain({})],
        providers: { dependencies: [], feeds: [feed({})], readIntervalMinutes: 5 },
      }),
      NOW,
    );
    expect(list.map((source) => [source.name, source.tone, source.state, source.detail])).toEqual([
      ["GitHub", "operational", "Read 4 min ago", "2 repositories · webhook 38 min ago"],
      ["Domains", "operational", "DNS 2 h ago · registration 5 h ago", "1 domain"],
      ["Status pages", "operational", "Read 2 min ago", "GitHub"],
    ]);
  });

  it("puts a stopped connector first, then one with a problem, with the problem as its detail", () => {
    const stopped = connector("cloudflare", {
      cloudflare: {
        token: "on",
        problem: "The token can read Worker code",
        lastReadAt: ago(3),
        guardCheckedAt: ago(120),
        workers: [],
      },
    });
    const list = sources(
      system({
        connectors: [github, connector("google-cloud-status"), stopped],
        providers: {
          dependencies: [],
          feeds: [
            feed({
              provider: "google-cloud",
              name: "Google Cloud",
              connector: "google-cloud-status",
              lastReadAt: ago(18),
              fresh: false,
              failures: 4,
              problem: "timeout",
            }),
          ],
          readIntervalMinutes: 5,
        },
      }),
      NOW,
    );
    expect(list.map((source) => [source.id, source.tone, source.state])).toEqual([
      ["cloudflare", "outage", "Stopped"],
      ["google-cloud-status", "attention", "Not read for 18 min"],
      ["github", "operational", "Read 4 min ago"],
    ]);
    expect(list[0]?.detail).toBe("The token can read Worker code");
    expect(list[1]?.detail).toBe("The last 4 reads timed out.");
  });

  it("needs attention when a repository or a domain's read fails", () => {
    const failing = connector("github", {
      status: {
        ...githubStatus,
        repositories: [{ repository: "example-org/inkwell", problem: "Not installed" }],
      },
    });
    const stale = domain({
      name: "example.net",
      dns: {
        readAt: ago(60 * 20),
        attemptedAt: ago(20),
        problem: "DNS read failed · HTTP 503",
        stale: true,
      },
    });
    const list = sources(
      system({ connectors: [failing, connector("domains")], domains: [domain({}), stale] }),
      NOW,
    );
    expect(list.map((source) => [source.id, source.tone, source.detail])).toEqual([
      ["github", "attention", "Not installed"],
      ["domains", "attention", "example.net: Read failed · HTTP 503"],
    ]);
    expect(list[1]?.state).toMatch(/^DNS not read since \S/);
  });

  it("keeps domains plain while a failed try is retried and the last answer still stands", () => {
    const retrying = domain({
      registration: {
        readAt: ago(25 * 60),
        attemptedAt: ago(50),
        problem: "Registration read failed · HTTP 429",
        stale: false,
        server: "rdap.cctld.au",
      },
    });
    const [only] = sources(
      system({ connectors: [connector("domains")], domains: [retrying] }),
      NOW,
    );
    expect([only?.tone, only?.state, only?.detail]).toEqual([
      "operational",
      "DNS 2 h ago · registration 25 h ago",
      "Registration retrying: read failed · HTTP 429",
    ]);
  });

  it("sums up certificates by their oldest read, and says a failed try or a wait in the detail", () => {
    const retrying = host({
      host: "api.example.com",
      read: {
        readAt: ago(25 * 60),
        attemptedAt: ago(30),
        problem: "Cert Spotter limited reads · HTTP 429",
        stale: false,
      },
    });
    const summary = (status: ConnectorView) => {
      const [only] = sources(system({ connectors: [status] }), NOW);
      return [only?.tone, only?.state, only?.detail, only?.credential];
    };
    expect(summary(certificates([host({})]))).toEqual([
      "operational",
      "Read 3 h ago",
      "1 host",
      "No credentials",
    ]);
    expect(summary(certificates([host({}), retrying]))).toEqual([
      "operational",
      "Read 25 h ago",
      "api.example.com: Retrying: Cert Spotter limited reads · HTTP 429",
      "No credentials",
    ]);
    expect(summary(certificates([host({}), retrying], ago(-20)))[2]).toBe("Paused by Cert Spotter");
    const keyed = connector("certificates", {
      certificates: { key: "on", pausedUntil: null, hosts: [host({})] },
    });
    expect(summary(keyed)[3]).toBe("SSLMate API key");
  });

  it("needs attention once a host's certificate read is stale", () => {
    const stale = host({
      read: {
        readAt: ago(3 * 24 * 60),
        attemptedAt: ago(40),
        problem: "Cert Spotter read failed · HTTP 503",
        stale: true,
      },
    });
    const [only] = sources(system({ connectors: [certificates([stale])] }), NOW);
    expect(only?.tone).toBe("attention");
    expect(only?.state).toMatch(/^Not read since \S/);
    expect(only?.detail).toBe("Cert Spotter read failed · HTTP 503");
  });

  it("says a connector without its secrets isn't set up, and waits quietly for a first read", () => {
    const off = connector("github", {
      status: { ...githubStatus, app: "off", lastReadAt: null, lastWebhookAt: null },
    });
    const unread = connector("listings", { listings: { lastReadAt: null, listings: [] } });
    const list = sources(system({ connectors: [off, unread] }), NOW);
    expect(list.map((source) => [source.id, source.tone, source.state])).toEqual([
      ["github", "none", "Not set up"],
      ["listings", "none", "Not read yet"],
    ]);
  });
});

describe("sectionTones", () => {
  it("dots Sources for a source that needs attention, Alerts when misconfigured, Usage above pace", () => {
    const tones = sectionTones(
      system({
        connectors: [connector("domains")],
        domains: [domain({ registration: { ...domain({}).registration, stale: true } })],
        alerts: { status: "misconfigured" } as SystemResponse["alerts"],
        usage: usage({ requests: measure("above_pace") }),
      }),
      NOW,
    );
    expect(tones).toEqual({
      overview: "operational",
      sources: "attention",
      alerts: "outage",
      usage: "suspect",
    });
  });

  it("leaves every tab plain when all is well, and Alerts quiet when email is off", () => {
    expect(
      sectionTones(
        system({ connectors: [github], alerts: { status: "off" } as SystemResponse["alerts"] }),
        NOW,
      ),
    ).toEqual({
      overview: "operational",
      sources: "operational",
      alerts: "none",
      usage: "operational",
    });
  });
});

describe("worstUsage", () => {
  it("takes the measure that needs the most attention", () => {
    expect(worstUsage(usage())).toBe("on_track");
    expect(
      worstUsage(usage({ requests: measure("above_pace"), d1RowsRead: measure("high") })),
    ).toBe("high");
    expect(worstUsage(usage({ alertEmails: { ...measure("capped"), basis: "cap" } }))).toBe(
      "capped",
    );
  });
});
