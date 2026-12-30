import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { readCertificates as readStored } from "../../db/certificates";
import { readCertificates } from "./read";
import { readCertificatesState } from "./state";

const db = env.DB;
const NOW = Date.parse("2026-12-08T00:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (time: number) => new Date(time).toISOString();
const OPTIONS = { key: "", until: Number.POSITIVE_INFINITY };

const issuance = (id: string, host: string, notAfter: number) => ({
  id,
  dns_names: [host],
  issuer: { friendly_name: "Let's Encrypt", name: "C=US, O=Let's Encrypt, CN=R11" },
  not_before: at(notAfter - 90 * DAY),
  not_after: at(notAfter),
  revoked: false,
});

/** Answers each host with its issuances on one page, then the empty last page. */
function fake(byHost: Record<string, unknown[]>, status = 200, headers: HeadersInit = {}) {
  const calls: URL[] = [];
  const fetcher = (url: URL) => {
    calls.push(url);
    if (status !== 200) return Promise.resolve(new Response(null, { status, headers }));
    if (url.searchParams.has("after")) return Promise.resolve(Response.json([]));
    const items = byHost[url.searchParams.get("domain") ?? ""] ?? [];
    return Promise.resolve(
      Response.json(items, {
        headers:
          items.length === 0
            ? {}
            : { link: '<https://api.certspotter.com/issuances?after=1>; rel="next"' },
      }),
    );
  };
  return { calls, fetcher };
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM certificates"),
    db.prepare("DELETE FROM system_state WHERE key = 'certificates_connector'"),
  ]);
});

describe("readCertificates", () => {
  it("reads each host once a day, writing a certificate only when a different one is read", async () => {
    const answers = { "www.example.com": [issuance("1", "www.example.com", NOW + 60 * DAY)] };
    const first = fake(answers);
    expect(
      await readCertificates(
        db,
        first.fetcher,
        ["www.example.com", "api.example.com"],
        NOW,
        OPTIONS,
      ),
    ).toEqual({ hosts: 2, asked: 2, read: 2, requests: 3, pausedUntil: null });
    expect(await readStored(db)).toEqual([
      {
        host: "www.example.com",
        notBefore: at(NOW - 30 * DAY),
        notAfter: at(NOW + 60 * DAY),
        issuer: "Let's Encrypt",
        issuerDn: "C=US, O=Let's Encrypt, CN=R11",
        names: ["www.example.com"],
        since: at(NOW),
      },
    ]);
    const state = await readCertificatesState(db);
    expect(state.hosts.map((host) => [host.host, host.found, host.problem])).toEqual([
      ["www.example.com", true, null],
      ["api.example.com", false, null],
    ]);
    expect(state.hour).toEqual({ start: at(NOW), requests: 3 });

    // Within the day nothing is due, and nothing is written.
    const quiet = fake(answers);
    expect(
      (
        await readCertificates(
          db,
          quiet.fetcher,
          ["www.example.com", "api.example.com"],
          NOW + HOUR,
          OPTIONS,
        )
      ).asked,
    ).toBe(0);
    expect(quiet.calls).toEqual([]);

    // A day later the same certificate leaves the row as it was; a renewed one replaces it.
    const later = NOW + DAY;
    await readCertificates(db, fake(answers).fetcher, ["www.example.com"], later, OPTIONS);
    expect((await readStored(db))[0]?.since).toBe(at(NOW));
    const renewed = {
      "www.example.com": [
        issuance("1", "www.example.com", NOW + 60 * DAY),
        issuance("2", "www.example.com", NOW + 120 * DAY),
      ],
    };
    await readCertificates(db, fake(renewed).fetcher, ["www.example.com"], later + DAY, OPTIONS);
    expect((await readStored(db)).map((row) => [row.notAfter, row.since])).toEqual([
      [at(NOW + 120 * DAY), at(later + DAY)],
    ]);
    // The host no longer monitored is gone, with its read.
    expect((await readCertificatesState(db)).hosts.map((host) => host.host)).toEqual([
      "www.example.com",
    ]);
  });

  it("keeps an expired certificate once none newer is found, so it's shown as expired", async () => {
    const hosts = ["www.example.com"];
    await readCertificates(
      db,
      fake({ "www.example.com": [issuance("1", "www.example.com", NOW + 2 * DAY)] }).fetcher,
      hosts,
      NOW,
      OPTIONS,
    );
    await readCertificates(db, fake({}).fetcher, hosts, NOW + 3 * DAY, OPTIONS);
    expect((await readStored(db)).map((row) => row.notAfter)).toEqual([at(NOW + 2 * DAY)]);
    expect((await readCertificatesState(db)).hosts[0]?.found).toBe(false);
  });

  it("keeps the last answer through a failure, retries within the hour, and waits when limited", async () => {
    const hosts = ["www.example.com", "api.example.com"];
    const failing = fake({}, 503);
    const summary = await readCertificates(db, failing.fetcher, hosts, NOW, OPTIONS);
    expect(summary).toMatchObject({ asked: 2, read: 0, requests: 2 });
    expect((await readCertificatesState(db)).hosts.map((host) => host.problem)).toEqual([
      "Cert Spotter read failed · HTTP 503",
      "Cert Spotter read failed · HTTP 503",
    ]);
    expect(
      (await readCertificates(db, fake({}).fetcher, hosts, NOW + 30 * 60_000, OPTIONS)).asked,
    ).toBe(0);

    // An hour on it's asked again; Cert Spotter limits it, so the other host waits too.
    const limited = fake({}, 429, { "retry-after": "1200" });
    const after = NOW + HOUR;
    expect(await readCertificates(db, limited.fetcher, hosts, after, OPTIONS)).toEqual({
      hosts: 2,
      asked: 1,
      read: 0,
      requests: 1,
      pausedUntil: at(after + 20 * 60_000),
    });
    expect(limited.calls).toHaveLength(1);
    const state = await readCertificatesState(db);
    expect(state.hosts.map((host) => [host.problem, host.attemptedAt])).toEqual([
      ["Cert Spotter limited reads · HTTP 429", at(after)],
      ["Cert Spotter read failed · HTTP 503", at(NOW)],
    ]);
    const waiting = fake({});
    await readCertificates(db, waiting.fetcher, hosts, after + 10 * 60_000, OPTIONS);
    expect(waiting.calls).toEqual([]);
  });

  it("sends no more than the hour's requests, and reads the rest in a later hour", async () => {
    const hosts = Array.from({ length: 35 }, (_, index) => `host${String(index)}.example.com`);
    const answers = Object.fromEntries(
      hosts.map((host, index) => [host, [issuance(String(index), host, NOW + 60 * DAY)]]),
    );
    const first = fake(answers);
    const summary = await readCertificates(db, first.fetcher, hosts, NOW, OPTIONS);
    // Two requests a host: 30 hosts in the hour's 60.
    expect(summary).toMatchObject({ asked: 30, read: 30, requests: 60 });
    expect(first.calls).toHaveLength(60);
    const sameHour = fake(answers);
    await readCertificates(db, sameHour.fetcher, hosts, NOW + 30 * 60_000, OPTIONS);
    expect(sameHour.calls).toEqual([]);
    const nextHour = fake(answers);
    expect((await readCertificates(db, nextHour.fetcher, hosts, NOW + HOUR, OPTIONS)).asked).toBe(
      5,
    );
  });
});
