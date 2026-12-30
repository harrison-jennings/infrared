import { describe, expect, it } from "vitest";
import { listingUrl, mapMarketplace, mapNpm, mapNpmTags, mapOpenVsx } from "./map";

const vscode = {
  node: "notes-vscode",
  marketplace: "vscode-marketplace" as const,
  extension: "acme.notes",
};
const openVsx = {
  node: "notes-openvsx",
  marketplace: "open-vsx" as const,
  extension: "acme.notes",
};
const npm = { node: "notes-cli", marketplace: "npm" as const, package: "@acme/notes-cli" };

describe("mapMarketplace", () => {
  it("keeps the newest released version, once per platform, leaving pre-releases out", () => {
    const body = {
      results: [
        {
          extensions: [
            {
              publisher: { publisherName: "acme", email: "someone@example.com" },
              versions: [
                {
                  version: "1.2.0",
                  lastUpdated: "2026-11-28T10:00:00Z",
                  properties: [{ key: "Microsoft.VisualStudio.Code.PreRelease", value: "true" }],
                },
                {
                  version: "1.1.8",
                  lastUpdated: "2026-11-27T09:46:00Z",
                  targetPlatform: "win32-x64",
                },
                {
                  version: "1.1.8",
                  lastUpdated: "2026-11-27T09:46:00Z",
                  targetPlatform: "linux-x64",
                },
                { version: "1.1.7", lastUpdated: "2026-11-16T09:40:00Z" },
                { version: "<script>", lastUpdated: "2026-11-01T00:00:00Z" },
              ],
            },
          ],
        },
      ],
    };
    expect(mapMarketplace(body, vscode)).toEqual({
      node: "notes-vscode",
      version: "1.1.8",
      publishedAt: "2026-11-27T09:46:00.000Z",
      versions: ["1.1.8", "1.1.7"],
      url: "https://marketplace.visualstudio.com/items?itemName=acme.notes",
    });
  });

  it("finds nothing when the query matches no extension", () => {
    expect(mapMarketplace({ results: [{ extensions: [] }] }, vscode)).toBeNull();
    expect(mapMarketplace("nonsense", vscode)).toBeNull();
  });
});

describe("mapOpenVsx", () => {
  it("keeps the newest version, when it was published, and every version listed", () => {
    const body = {
      version: "1.1.7",
      timestamp: "2026-11-16T09:44:43.319347Z",
      allVersions: { latest: "x", "1.1.7": "x", "1.1.6": "x", "pre-release": "x" },
      publishedBy: { loginName: "someone" },
    };
    expect(mapOpenVsx(body, openVsx)).toEqual({
      node: "notes-openvsx",
      version: "1.1.7",
      publishedAt: "2026-11-16T09:44:43.319Z",
      versions: ["1.1.7", "1.1.6"],
      url: "https://open-vsx.org/extension/acme/notes",
    });
  });
});

describe("listingUrl", () => {
  it("encodes the extension into each marketplace's page", () => {
    expect(listingUrl({ ...openVsx, extension: "a-b.c-d" })).toBe(
      "https://open-vsx.org/extension/a-b/c-d",
    );
    expect(listingUrl(npm)).toBe("https://www.npmjs.com/package/@acme/notes-cli");
  });
});

describe("mapNpm", () => {
  it("keeps the version latest names and the newest released versions, by publish time", () => {
    const body = {
      name: "@acme/notes-cli",
      "dist-tags": { latest: "1.2.0", next: "2.0.0-rc.1" },
      versions: { "1.0.0": {}, "1.1.9": {}, "1.2.0": {}, "2.0.0-rc.1": {}, "0.9.0": {} },
      time: {
        created: "2026-01-01T00:00:00Z",
        modified: "2026-11-28T10:00:00Z",
        "0.9.0": "2026-01-01T00:00:00Z",
        "1.0.0": "2026-03-01T00:00:00Z",
        // A backport, published after 1.2.0.
        "1.1.9": "2026-11-28T09:00:00Z",
        "1.2.0": "2026-11-20T09:00:00Z",
        "2.0.0-rc.1": "2026-11-28T10:00:00Z",
      },
      maintainers: [{ name: "acme", email: "someone@example.com" }],
    };
    expect(mapNpm(body, npm)).toEqual({
      node: "notes-cli",
      version: "1.2.0",
      publishedAt: "2026-11-20T09:00:00.000Z",
      versions: ["1.1.9", "1.2.0", "1.0.0", "0.9.0"],
      url: "https://www.npmjs.com/package/@acme/notes-cli",
    });
  });

  it("lists nothing live when latest names no version", () => {
    expect(mapNpm({ "dist-tags": {}, versions: { "1.0.0": {} }, time: {} }, npm)).toMatchObject({
      version: null,
      publishedAt: null,
      versions: ["1.0.0"],
    });
    expect(mapNpm("not a document", npm)).toBeNull();
  });
});

describe("mapNpmTags", () => {
  it("keeps only the version latest names", () => {
    expect(mapNpmTags({ latest: "1.2.0", next: "2.0.0-rc.1" }, npm)).toEqual({
      node: "notes-cli",
      version: "1.2.0",
      publishedAt: null,
      versions: ["1.2.0"],
      url: "https://www.npmjs.com/package/@acme/notes-cli",
    });
    expect(mapNpmTags({ latest: "<script>" }, npm)).toMatchObject({ version: null, versions: [] });
  });
});
