import { describe, expect, it } from "vitest";
import { domainOfHost, domainWarnings, hostsOnDomain } from "./domains";

const NOW = Date.parse("2026-12-07T06:00:00Z");
const DAY = 86_400_000;
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

describe("domainWarnings", () => {
  const quiet = {
    expires: { at: at(400), source: "registry" as const },
    nameServersChangedAt: null,
    dnssec: "signed" as const,
  };

  it("has none for a domain renewing later, unchanged and signed or unsigned", () => {
    expect(domainWarnings(quiet, NOW)).toEqual([]);
    expect(domainWarnings({ ...quiet, dnssec: "unsigned", expires: null }, NOW)).toEqual([]);
  });

  it("warns from 30 days before expiry, and after it", () => {
    expect(domainWarnings({ ...quiet, expires: { at: at(31), source: "declared" } }, NOW)).toEqual(
      [],
    );
    for (const days of [30, 7, -2]) {
      expect(
        domainWarnings({ ...quiet, expires: { at: at(days), source: "declared" } }, NOW),
      ).toEqual([{ kind: "expiring", at: at(days), source: "declared" }]);
    }
  });

  it("warns while DNSSEC is broken, and for 7 days after a name-server change", () => {
    expect(
      domainWarnings({ ...quiet, dnssec: "broken", nameServersChangedAt: at(-6) }, NOW),
    ).toEqual([{ kind: "dnssec" }, { kind: "name-servers", at: at(-6) }]);
    expect(domainWarnings({ ...quiet, nameServersChangedAt: at(-7) }, NOW)).toEqual([]);
  });
});

describe("hosts and domains", () => {
  it("matches a host to the listed domain it's on, never a lookalike", () => {
    const domains = [{ name: "example.com" }, { name: "example.com.au" }];
    expect(domainOfHost(domains, "WWW.example.com")?.name).toBe("example.com");
    expect(domainOfHost(domains, "shop.example.com.au")?.name).toBe("example.com.au");
    expect(domainOfHost(domains, "notexample.com")).toBeUndefined();
    expect(
      hostsOnDomain(["https://a.example.com/x", "https://a.example.com/y", "nope"], "example.com"),
    ).toEqual(["a.example.com"]);
  });
});
