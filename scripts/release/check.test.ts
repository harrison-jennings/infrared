import { describe, expect, it } from "vitest";
import { atLeast, distTag, releaseNotes, releaseProblems } from "./check.ts";

const changelog = `# Changelog

## Unreleased

- Something in progress.

## 0.2.0-rc.1

- Try the new release.

## 0.1.0

First release.

### Upgrading

Nothing to do.
`;

describe("releaseNotes", () => {
  it("returns the version's section, up to the next one", () => {
    expect(releaseNotes(changelog, "0.2.0-rc.1")).toBe("- Try the new release.");
    expect(releaseNotes(changelog, "0.1.0")).toBe(
      "First release.\n\n### Upgrading\n\nNothing to do.",
    );
  });

  it("matches the whole version, not a prefix", () => {
    expect(releaseNotes(changelog, "0.2.0")).toBeNull();
    expect(releaseNotes(changelog, "0.1")).toBeNull();
  });

  it("treats an empty section as missing", () => {
    expect(releaseNotes("## 0.3.0\n\n## 0.2.0\n- x", "0.3.0")).toBeNull();
  });
});

describe("releaseProblems", () => {
  it("passes a tag that matches a version with notes", () => {
    expect(releaseProblems("0.1.0", "v0.1.0", changelog)).toEqual([]);
    expect(releaseProblems("0.2.0-rc.1", undefined, changelog)).toEqual([]);
  });

  it("names each problem", () => {
    expect(releaseProblems("0.3.0", "v0.2.0", changelog)).toEqual([
      "The tag v0.2.0 doesn't match package.json's version: expected v0.3.0.",
      'CHANGELOG.md has no notes under "## 0.3.0".',
    ]);
    expect(releaseProblems("0.0.0", undefined, "## 0.0.0\n- x")).toEqual([
      "Set package.json's version before releasing.",
    ]);
    expect(releaseProblems("1.0", undefined, changelog)[0]).toMatch(/isn't semver/);
  });
});

describe("distTag", () => {
  it("publishes pre-releases as next", () => {
    expect(distTag("0.2.0-rc.1")).toBe("next");
    expect(distTag("0.2.0")).toBe("latest");
  });
});

describe("atLeast", () => {
  it("compares npm versions numerically", () => {
    expect(atLeast("11.5.1", "11.5.1")).toBe(true);
    expect(atLeast("11.10.0", "11.5.1")).toBe(true);
    expect(atLeast("10.9.2", "11.5.1")).toBe(false);
    expect(atLeast("11.5.0", "11.5.1")).toBe(false);
  });
});
