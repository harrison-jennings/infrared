import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONNECTORS } from "../../src/shared/connectors.ts";
import { END, renderConnectors, START, withConnectors } from "./render.ts";

const PATH = "docs/reference/permissions.md";

describe("the permissions page", () => {
  it("matches the connectors' manifests", async () => {
    // Regenerate with `npm run docs:permissions` after changing a manifest.
    const page = readFileSync(PATH, "utf8");
    expect(page).toBe(await withConnectors(page, PATH));
  });

  it("lists every connector, with each permission and why", () => {
    const text = renderConnectors();
    for (const manifest of Object.values(CONNECTORS)) {
      expect(text).toContain(`### ${manifest.name}`);
      for (const permission of manifest.permissions) {
        expect(text).toContain(`| ${permission.name} | Read | ${permission.why} |`);
      }
    }
  });

  it("refuses a page without its markers", async () => {
    await expect(withConnectors(`# Permissions\n\n${START}\n`, PATH)).rejects.toThrow(/markers/);
    await expect(withConnectors(`${END}\n${START}\n`, PATH)).rejects.toThrow(/markers/);
  });
});
