import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { CertificateView, DomainView } from "../../shared/api";
import type { Monitor } from "../../shared/topology";
import { recordDeliveryEvent, countSentSince, lastSettledEmail } from "../db/notifications";
import type { NoticePayload } from "../db/notices";
import type { AlertConfigResult } from "./config";
import { deliverPendingNotices } from "./deliver";
import { buildNoticeMessage } from "./message";
import { dueNotices, queueDueNotices } from "./notices";
import { RESEND_ENDPOINT } from "./resend";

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

const fresh = { readAt: at(-0.1), attemptedAt: at(-0.1), problem: null, stale: false };

function certificate(left: number, view: Partial<CertificateView> = {}): CertificateView {
  return {
    host: "www.example.com",
    certificate: {
      notBefore: at(left - 90),
      notAfter: at(left),
      issuer: "Google Trust Services",
      issuerDn: null,
      names: ["www.example.com"],
    },
    found: true,
    read: fresh,
    warning: left <= 14 ? { kind: "renewal-overdue", at: at(left) } : null,
    ...view,
  };
}

function domain(view: Partial<DomainView> = {}): DomainView {
  return {
    name: "example.com",
    hosts: [],
    nameServers: ["a.ns.example.org", "b.ns.example.org"],
    nameServersSince: at(-200),
    nameServersChangedAt: null,
    dnssec: "signed",
    expires: { at: at(200), source: "registry" },
    registrar: "Example Registrar, Inc.",
    statuses: [],
    dns: fresh,
    registration: { ...fresh, server: "rdap.example.org" },
    ...view,
  };
}

const MONITORS = [
  monitor("off", "https://www.example.com/old", false),
  monitor("www", "https://www.example.com/"),
];

const keys = (input: Partial<Parameters<typeof dueNotices>[0]>) =>
  dueNotices(
    {
      domains: [],
      dnssecSince: new Map(),
      changes: new Map(),
      certificates: [],
      monitors: MONITORS,
      ...input,
    },
    NOW,
  ).map((notice) => notice.key);

describe("dueNotices", () => {
  it("raises a certificate's overdue notice, then its last one 3 days before expiry", () => {
    expect(keys({ certificates: [certificate(30)] })).toEqual([]);
    expect(keys({ certificates: [certificate(9.5)] })).toEqual([
      `certificate/www.example.com/${at(9.5)}/overdue`,
    ]);
    expect(keys({ certificates: [certificate(2.5)] })).toEqual([
      `certificate/www.example.com/${at(2.5)}/final`,
    ]);
    expect(keys({ certificates: [certificate(-4)] })).toEqual([
      `certificate/www.example.com/${at(-4)}/final`,
    ]);
    // Not while its read is stale: a renewed certificate may simply not have been read.
    expect(keys({ certificates: [certificate(9.5, { read: { ...fresh, stale: true } })] })).toEqual(
      [],
    );
    const [notice] = dueNotices(
      {
        domains: [],
        dnssecSince: new Map(),
        changes: new Map(),
        certificates: [certificate(9.5)],
        monitors: MONITORS,
      },
      NOW,
    );
    expect(notice?.payload).toEqual({
      kind: "certificate",
      stage: "overdue",
      host: "www.example.com",
      monitor: "www",
      notBefore: at(-80.5),
      notAfter: at(9.5),
      issuer: "Google Trust Services",
      at: at(0),
    });
  });

  it("raises a domain's expiry 30 then 7 days ahead, trusting a declared date even unread", () => {
    const expiring = (days: number, view: Partial<DomainView> = {}) =>
      keys({ domains: [domain({ expires: { at: at(days), source: "registry" }, ...view })] });
    expect(expiring(31)).toEqual([]);
    expect(expiring(20)).toEqual([`domain-expiring/example.com/${at(20)}/30`]);
    expect(expiring(6)).toEqual([`domain-expiring/example.com/${at(6)}/7`]);
    const stale = { registration: { ...fresh, stale: true, server: null } };
    expect(expiring(6, stale)).toEqual([]);
    expect(
      keys({ domains: [domain({ expires: { at: at(6), source: "declared" }, ...stale })] }),
    ).toEqual([`domain-expiring/example.com/${at(6)}/7`]);
  });

  it("raises a name-server change for 7 days, and broken DNSSEC once per break", () => {
    const change = {
      domain: "example.com",
      at: at(-2),
      before: ["old.ns.example.org"],
      after: ["a.ns.example.org", "b.ns.example.org"],
    };
    expect(keys({ domains: [domain()], changes: new Map([["example.com", change]]) })).toEqual([
      `name-servers/example.com/${at(-2)}`,
    ]);
    expect(
      keys({
        domains: [domain()],
        changes: new Map([["example.com", { ...change, at: at(-8) }]]),
      }),
    ).toEqual([]);
    const since = new Map([["example.com", at(-1)]]);
    expect(keys({ domains: [domain({ dnssec: "broken" })], dnssecSince: since })).toEqual([
      `dnssec/example.com/${at(-1)}`,
    ]);
    expect(
      keys({
        domains: [domain({ dnssec: "broken", dns: { ...fresh, stale: true } })],
        dnssecSince: since,
      }),
    ).toEqual([]);
  });
});

describe("buildNoticeMessage", () => {
  const origin = "https://infrared.example.com";
  const certificatePayload: NoticePayload = {
    kind: "certificate",
    stage: "overdue",
    host: "compass-docs.example.com",
    monitor: "compass",
    notBefore: "2026-09-15T13:04:00.000Z",
    notAfter: "2026-12-14T13:04:00.000Z",
    issuer: "Google Trust Services",
    at: "2026-12-05T12:00:00.000Z",
  };

  it("says a certificate hasn't renewed, in amber, linked to its monitor", () => {
    const message = buildNoticeMessage(certificatePayload, origin, "UTC");
    expect(message.subject).toBe("Notice: compass-docs.example.com's certificate hasn't renewed");
    expect(message.text).toContain("It expires in 9 days. Nothing is down yet.");
    expect(message.text).toContain("Issued by:        Google Trust Services");
    expect(message.text).toContain(
      "Open the monitor: https://infrared.example.com/monitors/compass",
    );
    expect(message.text).toContain("One more notice 3 days before it expires.");
    expect(message.html).toContain("#9a5b00");
    expect(message.html).toContain("&#9679; Notice");
    expect(message.html).toContain("compass‑docs.example.com&#39;s certificate hasn&#39;t renewed");
    expect(message.html).toContain(">Open the monitor</a>");

    const expired = buildNoticeMessage(
      { ...certificatePayload, stage: "final", at: "2026-12-16T14:00:00.000Z" },
      origin,
      "UTC",
    );
    expect(expired.subject).toBe("Notice: compass-docs.example.com's certificate has expired");
    expect(expired.text).toContain("It expired 2 days ago.");
    expect(expired.text).toContain("This is the last notice for this certificate.");
  });

  it("says when a domain expires, where its name servers moved, and that DNSSEC broke", () => {
    const expiring = buildNoticeMessage(
      {
        kind: "domain_expiring",
        stage: 30,
        domain: "example.com",
        expiresAt: "2027-01-01T00:00:00.000Z",
        source: "declared",
        registrar: "Example Registrar, Inc.",
        at: "2026-12-08T00:00:00.000Z",
      },
      origin,
      "UTC",
    );
    expect(expiring.subject).toBe("Notice: example.com expires in 24 days");
    expect(expiring.text).toContain("Renew it with Example Registrar, Inc.\n");
    expect(expiring.text).not.toContain("Inc..");
    expect(expiring.text).toContain("1 Jan 2027 · declared in the topology");
    expect(expiring.text).toContain("Open Domains: https://infrared.example.com/monitors#domains");
    expect(expiring.text).toContain("One more notice 7 days before it expires.");

    const moved = buildNoticeMessage(
      {
        kind: "name_servers",
        domain: "example.com",
        changedAt: "2026-12-07T04:00:00.000Z",
        before: ["old.ns.example.org"],
        after: ["a.ns.example.org", "b.ns.example.org"],
        at: "2026-12-07T04:00:00.000Z",
      },
      origin,
      "UTC",
    );
    expect(moved.subject).toBe("Notice: example.com's name servers changed");
    expect(moved.text).toContain("Before:           old.ns.example.org");
    expect(moved.text).toContain("Now:              a.ns.example.org, b.ns.example.org");

    const broken = buildNoticeMessage(
      {
        kind: "dnssec",
        domain: "example.com",
        since: "2026-12-07T04:00:00.000Z",
        nameServers: ["a.ns.example.org"],
        at: "2026-12-07T04:00:00.000Z",
      },
      origin,
      "UTC",
    );
    expect(broken.subject).toBe("Notice: example.com's DNSSEC is broken");
    expect(broken.text).toContain("Resolvers that validate DNSSEC can't look it up.");
  });

  it("gives times in the install's time zone, and expiry dates in UTC", () => {
    const moved = buildNoticeMessage(
      {
        kind: "name_servers",
        domain: "example.com",
        changedAt: "2026-12-07T04:00:00.000Z",
        before: ["old.ns.example.org"],
        after: ["a.ns.example.org"],
        at: "2026-12-07T04:00:00.000Z",
      },
      origin,
      "Australia/Melbourne",
    );
    expect(moved.text).toContain("Seen in DNS 7 Dec 2026, 3:00 pm AEDT · 04:00 UTC.");
    const utc = buildNoticeMessage(certificatePayload, origin, "UTC");
    expect(utc.text).toContain("Expires:          14 Dec 2026, 1:04 pm UTC\n");
  });
});

describe("queueing and sending notices", () => {
  const alertEnv = {
    ...env,
    RESEND_API_KEY: "re_test",
    ALERT_FROM: "infrared <alerts@infrared.example.com>",
    DASHBOARD_ORIGIN: "https://infrared.example.com",
    ALERT_RECIPIENTS_JSON: JSON.stringify([
      { email: "first@example.com", label: "Personal inbox" },
      "second@example.com",
    ]),
  } as unknown as Env;
  const alerts: AlertConfigResult = {
    ok: true,
    config: {
      apiKey: "re_test",
      from: "infrared <alerts@infrared.example.com>",
      dashboardOrigin: "https://infrared.example.com",
      recipients: [
        { address: "first@example.com", label: "Personal inbox" },
        { address: "second@example.com", label: null },
      ],
    },
  };
  const sent: { body: Record<string, unknown>; key: string | null }[] = [];
  let status = 200;
  const deps = {
    fetch: (url: URL, init: RequestInit) => {
      if (url.href !== RESEND_ENDPOINT) return Promise.resolve(new Response(null, { status: 404 }));
      sent.push({
        body: JSON.parse(init.body as string) as Record<string, unknown>,
        key: new Headers(init.headers).get("idempotency-key"),
      });
      return Promise.resolve(
        Response.json(status === 200 ? { id: `msg-${String(sent.length)}` } : {}, { status }),
      );
    },
    now: () => NOW + 60_000,
  };
  const topology = { domains: [], monitors: MONITORS };

  beforeEach(async () => {
    sent.length = 0;
    status = 200;
    await db.batch([
      db.prepare("DELETE FROM notice_log"),
      db.prepare("DELETE FROM certificates"),
      db.prepare("DELETE FROM system_state WHERE key = 'certificates_connector'"),
      db
        .prepare(
          `INSERT INTO certificates (host, not_before, not_after, issuer, issuer_dn, names, since, updated_at)
           VALUES ('www.example.com', ?, ?, 'Google Trust Services', NULL, '["www.example.com"]', ?, ?)`,
        )
        .bind(at(-80), at(10), at(-80), at(-80)),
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
            ],
            pausedUntil: null,
            hour: null,
          }),
          at(0),
        ),
    ]);
  });

  it("queues a notice once per recipient, then sends each with its own idempotency key", async () => {
    expect(await queueDueNotices(db, alertEnv, topology, ["www.example.com"], NOW)).toBe(1);
    // The next run finds it queued already.
    expect(await queueDueNotices(db, alertEnv, topology, ["www.example.com"], NOW + 300_000)).toBe(
      0,
    );
    const key = `certificate/www.example.com/${at(10)}/overdue`;
    const rows = await db
      .prepare("SELECT id, recipient_label, status FROM notice_log ORDER BY id")
      .all();
    expect(rows.results).toEqual([
      { id: `notice/${key}/0`, recipient_label: "Personal inbox", status: "pending" },
      { id: `notice/${key}/1`, recipient_label: null, status: "pending" },
    ]);

    expect(
      await deliverPendingNotices(db, alerts, deps, { dailyCap: 50, timeZone: "UTC" }, 20),
    ).toEqual({
      sent: 2,
      failed: 0,
      suppressed: 0,
      retrying: 0,
    });
    expect(sent.map((email) => [email.key, email.body.to, email.body.subject])).toEqual([
      [
        `notice/${key}/0`,
        ["first@example.com"],
        "Notice: www.example.com's certificate hasn't renewed",
      ],
      [
        `notice/${key}/1`,
        ["second@example.com"],
        "Notice: www.example.com's certificate hasn't renewed",
      ],
    ]);
    // Notices count toward the day's emails, show as the last email, and track delivery.
    expect(await countSentSince(db, at(0))).toBeGreaterThanOrEqual(2);
    await db.batch(recordDeliveryEvent(db, "msg-1", "opened", at(0.01)));
    expect(await lastSettledEmail(db)).toMatchObject({ event: "notice" });
    const opened = await db
      .prepare("SELECT opened_at FROM notice_log WHERE provider_message_id = 'msg-1'")
      .first();
    expect(opened).toEqual({ opened_at: at(0.01) });
  });

  it("queues nothing while alert email is off", async () => {
    const off = { ...alertEnv, ALERT_RECIPIENTS_JSON: "[]" };
    expect(await queueDueNotices(db, off, topology, ["www.example.com"], NOW)).toBe(0);
  });

  it("holds notices back at the daily cap, sends none past the cycle's budget, and retries", async () => {
    await queueDueNotices(db, alertEnv, topology, ["www.example.com"], NOW);
    expect(
      await deliverPendingNotices(db, alerts, deps, { dailyCap: 50, timeZone: "UTC" }, 0),
    ).toEqual({
      sent: 0,
      failed: 0,
      suppressed: 0,
      retrying: 0,
    });
    status = 500;
    expect(
      await deliverPendingNotices(db, alerts, deps, { dailyCap: 50, timeZone: "UTC" }, 1),
    ).toMatchObject({ retrying: 1 });
    status = 200;
    const capped = await deliverPendingNotices(
      db,
      alerts,
      deps,
      { dailyCap: 0, timeZone: "UTC" },
      20,
    );
    expect(capped).toEqual({ sent: 0, failed: 0, suppressed: 2, retrying: 0 });
  });

  it("fails a notice whose recipient was removed", async () => {
    await queueDueNotices(db, alertEnv, topology, ["www.example.com"], NOW);
    const one: AlertConfigResult = {
      ok: true,
      config: { ...alerts.config, recipients: alerts.config.recipients.slice(0, 1) },
    };
    expect(
      await deliverPendingNotices(db, one, deps, { dailyCap: 50, timeZone: "UTC" }, 20),
    ).toMatchObject({
      sent: 1,
      failed: 1,
    });
  });
});
