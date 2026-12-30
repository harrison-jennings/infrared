import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { CompiledTopology } from "../../../shared/topology";
import { readListings as readStored } from "../../db/listings";
import { readListings } from "./read";
import { readListingsState } from "./state";

const db = env.DB;
const NOW = Date.parse("2026-11-29T12:00:00Z");

const topology: Pick<CompiledTopology, "projects"> = {
  projects: [
    {
      id: "notes",
      label: "Notes",
      repository: "acme/notes",
      icon: null,
      nodes: [
        {
          id: "notes-release",
          kind: "delivery",
          reportedBy: null,
          tool: null,
          label: "Release",
          pipeline: "github-actions",
          schedules: [],
          providers: [],
          source: null,
        },
        {
          id: "notes-vscode",
          kind: "listing",
          label: "acme.notes",
          marketplace: "vscode-marketplace",
          extension: "acme.notes",
        },
        {
          id: "notes-openvsx",
          kind: "listing",
          label: "acme/notes",
          marketplace: "open-vsx",
          extension: "acme.notes",
        },
      ],
      edges: [
        { from: "notes-release", to: "notes-vscode", relationship: "publishes" },
        { from: "notes-release", to: "notes-openvsx", relationship: "publishes" },
      ],
    },
  ],
};

interface Call {
  url: string;
  method: string;
  body: string | null;
  headers: Headers;
}

function fake(openVsxVersion: string, openVsxStatus = 200) {
  const calls: Call[] = [];
  const fetcher = (input: URL, init: RequestInit) => {
    calls.push({
      url: input.toString(),
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? init.body : null,
      headers: new Headers(init.headers),
    });
    if (input.hostname === "marketplace.visualstudio.com") {
      return Promise.resolve(
        Response.json({
          results: [
            {
              extensions: [
                { versions: [{ version: "1.1.8", lastUpdated: "2026-11-27T09:46:00Z" }] },
              ],
            },
          ],
        }),
      );
    }
    if (openVsxStatus !== 200)
      return Promise.resolve(new Response(null, { status: openVsxStatus }));
    return Promise.resolve(
      Response.json({
        version: openVsxVersion,
        timestamp: "2026-11-16T09:44:43Z",
        allVersions: { [openVsxVersion]: "x" },
      }),
    );
  };
  return { calls, fetcher };
}

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM listings"),
    db.prepare("DELETE FROM system_state WHERE key = 'listings_connector'"),
  ]);
});

describe("readListings", () => {
  it("reads each listing from its marketplace's public API, with no credentials", async () => {
    const { calls, fetcher } = fake("1.1.7");
    expect(await readListings(db, fetcher, topology, NOW)).toEqual({ listings: 2, read: 2 });
    const stored = await readStored(db, ["notes-vscode", "notes-openvsx"]);
    expect(stored.get("notes-vscode")).toMatchObject({ version: "1.1.8", versions: ["1.1.8"] });
    expect(stored.get("notes-openvsx")).toMatchObject({
      version: "1.1.7",
      changedAt: "2026-11-29T12:00:00.000Z",
    });
    expect(calls.map((call) => [call.method, new URL(call.url).hostname])).toEqual([
      ["POST", "marketplace.visualstudio.com"],
      ["GET", "open-vsx.org"],
    ]);
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({
      filters: [{ criteria: [{ filterType: 7, value: "acme.notes" }] }],
    });
    expect(calls.every((call) => call.headers.get("authorization") === null)).toBe(true);
    expect(await readListingsState(db)).toMatchObject({
      lastReadAt: "2026-11-29T12:00:00.000Z",
      listings: [
        { node: "notes-vscode", problem: null },
        { node: "notes-openvsx", problem: null },
      ],
    });
  });

  it("keeps when a version last changed, and a listing's last read when its marketplace fails", async () => {
    await readListings(db, fake("1.1.7").fetcher, topology, NOW);
    await readListings(db, fake("1.1.7").fetcher, topology, NOW + 300_000);
    expect((await readStored(db, ["notes-openvsx"])).get("notes-openvsx")?.changedAt).toBe(
      "2026-11-29T12:00:00.000Z",
    );
    await readListings(db, fake("1.1.8").fetcher, topology, NOW + 600_000);
    expect((await readStored(db, ["notes-openvsx"])).get("notes-openvsx")).toMatchObject({
      version: "1.1.8",
      changedAt: "2026-11-29T12:10:00.000Z",
    });

    await readListings(db, fake("x", 503).fetcher, topology, NOW + 900_000);
    expect((await readStored(db, ["notes-openvsx"])).get("notes-openvsx")?.version).toBe("1.1.8");
    const state = await readListingsState(db);
    expect(state?.lastReadAt).toBe("2026-11-29T12:10:00.000Z");
    expect(state?.listings).toContainEqual({
      node: "notes-openvsx",
      problem: "Read failed · HTTP 503",
    });
  });
});
