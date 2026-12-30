import { describe, expect, it } from "vitest";
import {
  CertificateReadError,
  nextAfter,
  OutOfRequests,
  pauseFor,
  pickCertificate,
  readHostCertificate,
} from "./certspotter";

const NOW = Date.parse("2026-12-08T00:00:00Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString().replace(".000", "");

/** An issuance as Cert Spotter gives one with dns_names and issuer expanded. */
const issuance = (id: string, names: string[], notAfter: number, extra: object = {}) => ({
  id,
  tbs_sha256: "00",
  cert_sha256: "00",
  pubkey_sha256: "00",
  dns_names: names,
  issuer: {
    friendly_name: "Google Trust Services",
    pubkey_sha256: "00",
    name: "C=US, O=Google Trust Services, CN=WE1",
  },
  not_before: at(notAfter - 90),
  not_after: at(notAfter),
  revoked: false,
  ...extra,
});

describe("pickCertificate", () => {
  it("keeps the unexpired, unrevoked certificate covering the host that expires last", () => {
    const picked = pickCertificate(
      [
        issuance("1", ["example.com", "*.example.com"], 40),
        issuance("2", ["www.example.com"], 80, { revoked: true }),
        issuance("3", ["other.example.org"], 85),
        issuance("4", ["*.example.com", "example.com"], 60),
        issuance("5", ["www.example.com"], -1),
        { id: "6", dns_names: ["www.example.com"], not_after: "soon" },
      ],
      "www.example.com",
      NOW,
    );
    expect(picked).toEqual({
      notBefore: new Date(NOW - 30 * DAY).toISOString(),
      notAfter: new Date(NOW + 60 * DAY).toISOString(),
      issuer: "Google Trust Services",
      issuerDn: "C=US, O=Google Trust Services, CN=WE1",
      names: ["*.example.com", "example.com"],
    });
    expect(
      pickCertificate([issuance("1", ["example.com"], 40)], "www.example.com", NOW),
    ).toBeNull();
  });
});

describe("nextAfter and pauseFor", () => {
  it("reads the next page's cursor, and only a numeric one", () => {
    expect(
      nextAfter(
        '<https://api.certspotter.com/issuances?after=18605860762&domain=example.com>; rel="next"',
      ),
    ).toBe("18605860762");
    expect(nextAfter('<https://api.certspotter.com/issuances?after=x>; rel="next"')).toBeNull();
    expect(nextAfter(null)).toBeNull();
  });

  it("waits as asked, between 5 minutes and an hour", () => {
    expect(pauseFor("1200")).toBe(20 * 60_000);
    expect(pauseFor("1")).toBe(5 * 60_000);
    expect(pauseFor("86400")).toBe(60 * 60_000);
    expect(pauseFor(null)).toBe(60 * 60_000);
  });
});

describe("readHostCertificate", () => {
  function fake(pages: Response[]) {
    const calls: { url: URL; init: RequestInit }[] = [];
    const fetcher = (url: URL, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(pages.shift() ?? Response.json([]));
    };
    return { calls, fetcher };
  }
  const page = (items: unknown[], after: string | null) =>
    Response.json(items, {
      headers:
        after === null
          ? {}
          : {
              link: `<https://elsewhere.example/issuances?after=${after}&domain=x>; rel="next"`,
            },
    });

  it("follows pages on Cert Spotter's own address, with GETs and the key when there is one", async () => {
    const { calls, fetcher } = fake([
      page([issuance("1", ["www.example.com"], 30)], "1"),
      page([issuance("2", ["www.example.com"], 70)], "2"),
      page([], null),
    ]);
    const budget = { left: 10 };
    const certificate = await readHostCertificate(
      fetcher,
      "www.example.com",
      "secret-key",
      budget,
      5,
      NOW,
    );
    expect(certificate?.notAfter).toBe(new Date(NOW + 70 * DAY).toISOString());
    expect(budget.left).toBe(7);
    expect(calls.map((call) => call.url.toString())).toEqual([
      "https://api.certspotter.com/v1/issuances?domain=www.example.com&match_wildcards=true&expand=dns_names&expand=issuer",
      "https://api.certspotter.com/v1/issuances?domain=www.example.com&match_wildcards=true&expand=dns_names&expand=issuer&after=1",
      "https://api.certspotter.com/v1/issuances?domain=www.example.com&match_wildcards=true&expand=dns_names&expand=issuer&after=2",
    ]);
    for (const call of calls) {
      expect(call.init.method).toBe("GET");
      expect(call.init.redirect).toBe("manual");
      expect(new Headers(call.init.headers).get("authorization")).toBe("Bearer secret-key");
    }
  });

  it("sends no credentials without a key, and stops when the hour's requests run out", async () => {
    const { calls, fetcher } = fake([page([], "1"), page([], null)]);
    await expect(
      readHostCertificate(fetcher, "www.example.com", "", { left: 1 }, 5, NOW),
    ).resolves.toBeNull();
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBeNull();

    const more = fake([page([issuance("1", ["www.example.com"], 30)], "1")]);
    await expect(
      readHostCertificate(more.fetcher, "www.example.com", "", { left: 1 }, 5, NOW),
    ).rejects.toBeInstanceOf(OutOfRequests);
  });

  it("names each failure with a fixed template, and how long to wait when limited", async () => {
    const fails = async (response: Response | Error, key = "") => {
      const fetcher = () =>
        response instanceof Error ? Promise.reject(response) : Promise.resolve(response);
      try {
        await readHostCertificate(fetcher, "www.example.com", key, { left: 5 }, 5, NOW);
      } catch (error) {
        return error instanceof CertificateReadError ? [error.problem, error.pauseMs] : error;
      }
      return null;
    };
    expect(
      await fails(new Response(null, { status: 429, headers: { "retry-after": "600" } })),
    ).toEqual(["Cert Spotter limited reads · HTTP 429", 10 * 60_000]);
    expect(await fails(new Response(null, { status: 503 }))).toEqual([
      "Cert Spotter read failed · HTTP 503",
      null,
    ]);
    expect(await fails(new Response(null, { status: 401 }), "bad-key")).toEqual([
      "Cert Spotter refused the API key · HTTP 401",
      null,
    ]);
    expect(await fails(new Error("network"))).toEqual(["Cert Spotter read failed", null]);
    expect(await fails(new Response("{}"))).toEqual(["Cert Spotter read failed", null]);
    const endless = () => Promise.resolve(page([issuance("9", ["www.example.com"], 30)], "9"));
    await expect(
      readHostCertificate(endless, "www.example.com", "", { left: 10 }, 3, NOW),
    ).rejects.toMatchObject({ problem: "Too many certificates to read" });
  });
});
