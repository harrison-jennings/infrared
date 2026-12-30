import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, DASHBOARD_POLICY } from "./content-security-policy.ts";

describe("the dashboard's Content Security Policy", () => {
  it("allows only the dashboard's own origin, and no inline script or style", () => {
    expect(DASHBOARD_POLICY).toContain("default-src 'none'");
    expect(DASHBOARD_POLICY).toContain("script-src 'self'");
    expect(DASHBOARD_POLICY).toContain("style-src 'self'");
    expect(DASHBOARD_POLICY).toContain("connect-src 'self'");
    expect(DASHBOARD_POLICY).not.toContain("unsafe");
    expect(DASHBOARD_POLICY).not.toMatch(/https?:|\*/);
  });

  it("goes into the built page only, first in its head", () => {
    const plugin = contentSecurityPolicy();
    expect(plugin.apply).toBe("build");
    const transform = plugin.transformIndexHtml as { handler: () => unknown };
    expect(transform.handler()).toEqual([
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: DASHBOARD_POLICY },
        injectTo: "head-prepend",
      },
    ]);
  });

  it("has a page with no inline script for it to refuse", () => {
    const page = readFileSync("index.html", "utf8");
    for (const [, attributes] of page.matchAll(/<script\b([^>]*)>/gi)) {
      expect(attributes).toMatch(/\ssrc="/);
    }
  });

  it("is backed by headers that require HTTPS and refuse framing and sniffing", () => {
    const headers = readFileSync("public/_headers", "utf8");
    expect(headers).toMatch(
      /^\/\*\n(?: {2}.+\n)*? {2}Strict-Transport-Security: max-age=63072000$/m,
    );
    expect(headers).toMatch(/^\/\*\n(?: {2}.+\n)*? {2}X-Frame-Options: DENY$/m);
    expect(headers).toMatch(/^ {2}X-Content-Type-Options: nosniff$/m);
  });
});
