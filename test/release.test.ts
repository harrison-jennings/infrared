import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("the release workflow", () => {
  it("publishes each package from a ./ path, which npm can't mistake for a GitHub repository", () => {
    const workflow = readFileSync(".github/workflows/release.yml", "utf8");
    const targets = [...workflow.matchAll(/npm publish (\S+)/g)].map(([, target]) => target);
    expect(targets).toEqual(["./dist/package", "./dist/create-infrared"]);
  });
});
