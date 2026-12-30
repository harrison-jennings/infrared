import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function previewUrl(branch: string, worker?: string): string {
  return execFileSync(
    "bash",
    ["scripts/deployments/preview-url.sh", branch, ...(worker === undefined ? [] : [worker])],
    { encoding: "utf8" },
  ).trim();
}

describe("preview-url.sh", () => {
  it.each([
    [
      "feat/functional-ui",
      "https://feat-functional-ui-infrared-dev.harrisonjennings-au.workers.dev/",
    ],
    [
      "Fix/Uppercase_Branch",
      "https://fix-uppercase-branch-infrared-dev.harrisonjennings-au.workers.dev/",
    ],
    [
      "dependabot/npm_and_yarn/vite-8.4.0",
      "https://dependabot-npm-and-yarn-vite-8-4-0-infrared-dev.harrisonjennings-au.workers.dev/",
    ],
    [
      "--leading/and/trailing--",
      "https://leading-and-trailing-infrared-dev.harrisonjennings-au.workers.dev/",
    ],
  ])("maps %s to its Preview URL", (branch, expected) => {
    expect(previewUrl(branch)).toBe(expected);
  });

  it("prints nothing when the hostname would be too long to predict", () => {
    expect(previewUrl(`feat/${"a".repeat(60)}`)).toBe("");
    // The status page's longer name reaches the limit sooner.
    expect(previewUrl(`feat/${"a".repeat(44)}`)).not.toBe("");
    expect(previewUrl(`feat/${"a".repeat(44)}`, "infrared-dev-status")).toBe("");
  });

  it("names the status page's and the website's Previews after their own Workers, and refuses any other", () => {
    expect(previewUrl("feat/functional-ui", "infrared-dev-status")).toBe(
      "https://feat-functional-ui-infrared-dev-status.harrisonjennings-au.workers.dev/",
    );
    expect(previewUrl("feat/functional-ui", "infrared-site")).toBe(
      "https://feat-functional-ui-infrared-site.harrisonjennings-au.workers.dev/",
    );
    expect(() => previewUrl("feat/functional-ui", "other")).toThrow();
  });
});

describe("preview-comment.sh", () => {
  const comment = (branch: string) =>
    execFileSync("bash", ["scripts/deployments/preview-comment.sh", branch], { encoding: "utf8" });

  it("starts with its marker and links each Worker's Preview", () => {
    const body = comment("feat/functional-ui");
    expect(body.startsWith("<!-- preview-links -->\n")).toBe(true);
    expect(body).toContain(
      "| infrared | [feat-functional-ui-infrared-dev.harrisonjennings-au.workers.dev](https://feat-functional-ui-infrared-dev.harrisonjennings-au.workers.dev/) |",
    );
    expect(body).toContain(
      "| Status page | [feat-functional-ui-infrared-dev-status.harrisonjennings-au.workers.dev](https://feat-functional-ui-infrared-dev-status.harrisonjennings-au.workers.dev/) |",
    );
    expect(body).toContain(
      "| Website | [feat-functional-ui-infrared-site.harrisonjennings-au.workers.dev](https://feat-functional-ui-infrared-site.harrisonjennings-au.workers.dev/) |",
    );
  });

  it("says so when a branch name is too long to predict an address", () => {
    const body = comment(`feat/${"a".repeat(44)}`);
    expect(body).toContain("| infrared | [feat-aaaa");
    expect(body).toContain(
      "| Status page | The branch name is too long to predict its address; open it from the Cloudflare dashboard. |",
    );
  });
});

describe("smoke-test.sh", () => {
  it("skips, successfully and without any request, until the Access service token is set", () => {
    const env = { ...process.env };
    delete env.CF_ACCESS_CLIENT_ID;
    delete env.CF_ACCESS_CLIENT_SECRET;
    const output = execFileSync(
      "bash",
      [
        "scripts/deployments/smoke-test.sh",
        "https://unreachable.invalid",
        "b551dc9f-6f71-4b34-9e2a-2b893b464647",
      ],
      { encoding: "utf8", env },
    );
    expect(output).toContain("Smoke test skipped");
  });
});

describe("site-smoke-test.sh", () => {
  it("skips, successfully and without any request, until the Access service token is set", () => {
    const env = { ...process.env };
    delete env.CF_ACCESS_CLIENT_ID;
    delete env.CF_ACCESS_CLIENT_SECRET;
    const output = execFileSync(
      "bash",
      ["scripts/deployments/site-smoke-test.sh", "https://unreachable.invalid"],
      { encoding: "utf8", env },
    );
    expect(output).toContain("Smoke test skipped");
  });
});

describe("version-url.sh", () => {
  const versionUrl = (summary: string, worker?: string) =>
    execFileSync(
      "bash",
      ["scripts/deployments/version-url.sh", summary, ...(worker === undefined ? [] : [worker])],
      { encoding: "utf8" },
    ).trim();

  it("finds the deployed version in Cloudflare's check summary", () => {
    const summary =
      "\nBuild ID: [eb730e71](https://dash.cloudflare.com/x)\nScript: [infrared](https://dash.cloudflare.com/y)\nVersion ID: b551dc9f-6f71-4b34-9e2a-2b893b464647\n";
    expect(versionUrl(summary)).toBe(
      "https://b551dc9f-infrared-dev.harrisonjennings-au.workers.dev b551dc9f-6f71-4b34-9e2a-2b893b464647",
    );
  });

  it("names the website's version after its own Worker", () => {
    expect(versionUrl("Version ID: b551dc9f-6f71-4b34-9e2a-2b893b464647", "infrared-site")).toBe(
      "https://b551dc9f-infrared-site.harrisonjennings-au.workers.dev b551dc9f-6f71-4b34-9e2a-2b893b464647",
    );
  });

  it("prints nothing when the summary names no version", () => {
    expect(versionUrl("Build failed")).toBe("");
    expect(versionUrl("Version ID: not-a-uuid")).toBe("");
  });
});
