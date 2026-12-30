import { describe, expect, it } from "vitest";
import {
  certificateHost,
  certificateHosts,
  certificateWarning,
  covers,
  readsCertificates,
  renewalOverdueMs,
} from "./certificates";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-08T00:00:00Z");
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

describe("certificateHosts", () => {
  it("takes each enabled monitor's HTTPS host once, in order, and nothing a public certificate can't name", () => {
    expect(
      certificateHosts([
        { url: "https://WWW.example.com/health", enabled: true },
        { url: "https://www.example.com/", enabled: true },
        { url: "https://api.example.com/", enabled: false },
        { url: "http://plain.example.com/", enabled: true },
        { url: "https://192.0.2.10/", enabled: true },
        { url: "https://[2001:db8::1]/", enabled: true },
        { url: "https://localhost:8443/", enabled: true },
        { url: "not a url", enabled: true },
        { url: "https://status.example.org:8443/ok", enabled: true },
      ]),
    ).toEqual(["www.example.com", "status.example.org"]);
    expect(certificateHost("http://example.com/")).toBeNull();
    expect(readsCertificates({ monitors: [{ url: "https://example.com/", enabled: false }] })).toBe(
      false,
    );
  });
});

describe("covers", () => {
  it("matches the host's own name, or a wildcard for its parent only", () => {
    expect(covers("www.example.com", "www.example.com")).toBe(true);
    expect(covers("*.example.com", "www.example.com")).toBe(true);
    expect(covers("*.EXAMPLE.com", "www.example.com")).toBe(true);
    expect(covers("*.example.com", "example.com")).toBe(false);
    expect(covers("*.example.com", "a.b.example.com")).toBe(false);
    expect(covers("example.com", "www.example.com")).toBe(false);
  });
});

describe("certificateWarning", () => {
  it("is overdue 14 days before a 90-day certificate expires, and stays once it has", () => {
    const certificate = (left: number) => ({ notBefore: at(left - 90), notAfter: at(left) });
    expect(renewalOverdueMs(at(-90), at(0))).toBe(14 * DAY);
    expect(certificateWarning(certificate(15), NOW)).toBeNull();
    expect(certificateWarning(certificate(14), NOW)).toEqual({
      kind: "renewal-overdue",
      at: at(14),
    });
    expect(certificateWarning(certificate(-2), NOW)).toEqual({
      kind: "renewal-overdue",
      at: at(-2),
    });
  });

  it("uses a third of the lifetime for a short certificate", () => {
    // Six days: overdue with two left.
    expect(renewalOverdueMs(at(0), at(6))).toBe(2 * DAY);
    expect(certificateWarning({ notBefore: at(-3), notAfter: at(3) }, NOW)).toBeNull();
    expect(certificateWarning({ notBefore: at(-4), notAfter: at(2) }, NOW)).not.toBeNull();
  });
});
