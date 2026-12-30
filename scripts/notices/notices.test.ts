import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderNotices, shippedPackages } from "./notices.ts";

describe("third-party notices", () => {
  it("matches the installed production dependencies", () => {
    // Regenerate with `node scripts/third-party-notices.ts` after changing production dependencies.
    expect(readFileSync("THIRD_PARTY_NOTICES.md", "utf8")).toBe(renderNotices());
  });

  it("leaves out development and type-only packages", () => {
    const names = shippedPackages(".").map((path) => path.slice(path.lastIndexOf("node_modules/")));
    expect(names).toContain("node_modules/react");
    expect(names).toContain("node_modules/@fontsource-variable/geist");
    expect(names).not.toContain("node_modules/vite");
    expect(names).not.toContain("node_modules/wrangler");
    expect(names.some((name) => name.startsWith("node_modules/@types/"))).toBe(false);
  });

  it("credits what only the demo bundles", () => {
    expect(renderNotices()).toMatch(/## The demo\n[\s\S]*### sql\.js\n\n- Licence: MIT/);
  });

  it("ships nothing under a copyleft licence", () => {
    const licences = [...renderNotices().matchAll(/^- Licence: (.+)$/gm)].map((match) => match[1]);
    expect(licences.length).toBeGreaterThan(0);
    for (const licence of licences) {
      expect(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "OFL-1.1"]).toContain(
        licence,
      );
    }
  });
});
