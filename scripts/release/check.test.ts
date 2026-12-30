import { describe, expect, it } from "vitest";
import { atLeast, distTag, releaseNotes, releaseProblems, unwrap } from "./check.ts";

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

describe("unwrap", () => {
  it("puts each paragraph and list item on one line", () => {
    expect(
      unwrap("A first\nparagraph.\n\n- **An item,** wrapped\n  onto two lines.\n- Another."),
    ).toBe("A first paragraph.\n\n- **An item,** wrapped onto two lines.\n- Another.");
  });

  it("keeps headings, nested lists, quotes and tables on their own lines", () => {
    const markdown = "### Upgrading\nNothing.\n- One\n  - Nested\n> Quoted\n| a | b |\n| - | - |";
    expect(unwrap(markdown)).toBe(markdown);
  });

  it("leaves code blocks as written", () => {
    const markdown = "Run:\n\n```sh\nnpm install\nnpx infrared deploy\n```\nThen deploy.";
    expect(unwrap(markdown)).toBe(markdown);
  });
});

describe("releaseNotes and unwrap", () => {
  it("joins the changelog's wrapped lines in a version's notes", () => {
    const wrapped =
      "# Changelog\n\n## 1.0.0\n\nA sentence wrapped\nacross lines.\n\n- An item wrapped\n  across lines.\n";
    expect(releaseNotes(wrapped, "1.0.0")).toBe(
      "A sentence wrapped across lines.\n\n- An item wrapped across lines.",
    );
  });
});
