import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Monitor, Project } from "../../shared/topology";
import {
  certificateAttachments,
  certificateItems,
  certificatesStatus,
  hostCertificate,
} from "./certificates";

const db = env.DB;
const NOW = Date.parse("2026-12-08T00:00:00Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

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

beforeEach(async () => {
  const insert = db.prepare(
    `INSERT INTO certificates (host, not_before, not_after, issuer, issuer_dn, names, since, updated_at)
     VALUES (?, ?, ?, 'Google Trust Services', NULL, ?, ?, ?)`,
  );
  await db.batch([
    db.prepare("DELETE FROM certificates"),
    db.prepare("DELETE FROM system_state WHERE key = 'certificates_connector'"),
    insert.bind("www.example.com", at(-80), at(10), '["www.example.com"]', at(-80), at(-80)),
    insert.bind("api.example.com", at(-20), at(70), '["*.example.com"]', at(-20), at(-20)),
    insert.bind("gone.example.com", at(-20), at(70), "[]", at(-20), at(-20)),
    db
      .prepare(
        "INSERT INTO system_state (key, value, updated_at) VALUES ('certificates_connector', ?, ?)",
      )
      .bind(
        JSON.stringify({
          hosts: [
            {
              host: "www.example.com",
              attemptedAt: at(-0.1),
              readAt: at(-0.1),
              problem: null,
              found: true,
            },
            {
              host: "api.example.com",
              attemptedAt: at(-0.02),
              readAt: at(-3),
              problem: "Cert Spotter read failed · HTTP 503",
              found: true,
            },
          ],
          pausedUntil: at(0.01),
          hour: { start: at(-0.02), requests: 4 },
        }),
        at(0),
      ),
  ]);
});

describe("certificatesStatus", () => {
  it("joins each monitored host's certificate and read, with its warning", async () => {
    const status = await certificatesStatus(
      db,
      env,
      ["www.example.com", "api.example.com", "new.example.com"],
      NOW,
    );
    expect(status.key).toBe("off");
    expect(status.pausedUntil).toBe(at(0.01));
    expect(status.hosts).toEqual([
      {
        host: "www.example.com",
        certificate: {
          notBefore: at(-80),
          notAfter: at(10),
          issuer: "Google Trust Services",
          issuerDn: null,
          names: ["www.example.com"],
        },
        found: true,
        read: { readAt: at(-0.1), attemptedAt: at(-0.1), problem: null, stale: false },
        warning: { kind: "renewal-overdue", at: at(10) },
      },
      expect.objectContaining({
        host: "api.example.com",
        read: {
          readAt: at(-3),
          attemptedAt: at(-0.02),
          problem: "Cert Spotter read failed · HTTP 503",
          stale: true,
        },
        warning: null,
      }),
      {
        host: "new.example.com",
        certificate: null,
        found: null,
        read: { readAt: null, attemptedAt: null, problem: null, stale: true },
        warning: null,
      },
    ]);
  });

  it("reads nothing when no host is monitored", async () => {
    expect(await certificatesStatus(db, env, [], NOW)).toEqual({
      key: "off",
      pausedUntil: null,
      hosts: [],
    });
  });
});

describe("certificate warnings on the map", () => {
  const views = async () =>
    (await certificatesStatus(db, env, ["www.example.com", "api.example.com"], NOW)).hosts;
  const endpoint = { id: "www-endpoint", kind: "endpoint" as const, label: "www", monitor: "www" };

  it("finds a monitored address's certificate by its HTTPS host", async () => {
    expect(hostCertificate(await views(), "https://WWW.example.com/health")?.host).toBe(
      "www.example.com",
    );
    expect(hostCertificate(await views(), "http://www.example.com/")).toBeNull();
  });

  it("gives an enabled endpoint a row while its renewal is overdue", async () => {
    expect(
      certificateAttachments(endpoint, monitor("www", "https://www.example.com/"), await views()),
    ).toEqual([
      {
        kind: "certificate",
        id: "www-endpoint:certificate",
        host: "www.example.com",
        warning: { kind: "renewal-overdue", at: at(10) },
      },
    ]);
    expect(
      certificateAttachments(endpoint, monitor("api", "https://api.example.com/"), await views()),
    ).toEqual([]);
    expect(
      certificateAttachments(
        endpoint,
        monitor("www", "https://www.example.com/", false),
        await views(),
      ),
    ).toEqual([]);
  });

  it("gives a project one header item per host, for the first enabled endpoint on it", async () => {
    const project: Project = {
      id: "site",
      label: "Site",
      repository: "acme/site",
      icon: null,
      nodes: [
        { id: "off-endpoint", kind: "endpoint", label: "old", monitor: "old" },
        { id: "www-endpoint", kind: "endpoint", label: "www", monitor: "www" },
        { id: "health-endpoint", kind: "endpoint", label: "health", monitor: "health" },
        { id: "api-endpoint", kind: "endpoint", label: "api", monitor: "api" },
      ],
      edges: [],
    };
    const monitors = new Map(
      [
        monitor("old", "https://www.example.com/old", false),
        monitor("www", "https://www.example.com/"),
        monitor("health", "https://www.example.com/health"),
        monitor("api", "https://api.example.com/"),
      ].map((entry) => [entry.id, entry]),
    );
    expect(certificateItems(project, monitors, await views())).toEqual([
      {
        kind: "certificate-warning",
        node: "www-endpoint",
        monitor: "www",
        host: "www.example.com",
        warning: { kind: "renewal-overdue", at: at(10) },
      },
    ]);
  });
});
