import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderBanner } from "./banner.ts";

describe("the README's banner", () => {
  it.each(["dark", "light"] as const)(
    "is up to date in the %s theme (npm run site:banner)",
    async (theme) => {
      const committed = readFileSync(`.github/readme/banner-${theme}.svg`, "utf8");
      expect(await renderBanner(theme)).toBe(committed);
    },
  );

  it("runs a light along each wire, and holds it still for reduced motion", async () => {
    const svg = await renderBanner("dark");
    expect(svg.match(/class="light"/g)).toHaveLength(3);
    expect(svg).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.light\{animation:none/);
    expect(svg).not.toContain("#010203");
  });
});
