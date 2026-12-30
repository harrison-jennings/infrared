import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type DemoServer, startDemo } from "@infrared/demo-server";

const migrations = readdirSync("migrations")
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(`migrations/${name}`, "utf8"));

let server: DemoServer;

beforeAll(async () => {
  // The demo's minute clock stays still: these tests only read.
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  server = await startDemo({
    wasmUrl: createRequire(import.meta.url).resolve("sql.js/dist/sql-wasm.wasm"),
    migrations,
    origin: "https://demo.example",
  });
});

afterAll(() => {
  vi.useRealTimers();
});

const get = async (path: string) => {
  const response = await server.fetch(path, { headers: { Accept: "application/json" } });
  const body: unknown = await response.json();
  return { status: response.status, body };
};

describe("the demo's in-page server", () => {
  it("answers every page's reads from the sample data", async () => {
    const reads = [
      "/api/summary",
      "/api/topology",
      "/api/topology/changed",
      "/api/monitors",
      "/api/monitors/stats?window=24h",
      "/api/monitors/atlas-site",
      "/api/monitors/atlas-site/stats?window=30d",
      "/api/incidents",
      "/api/heartbeats",
      "/api/heartbeats/stats?window=30d",
      "/api/maintenance",
      "/api/domains",
      "/api/system",
      "/api/system/budget",
      "/api/projects/atlas/history?range=30d&utcOffset=600",
      "/api/nodes/atlas-repo",
    ];
    for (const path of reads) {
      expect({ path, status: (await get(path)).status }).toEqual({ path, status: 200 });
    }
  });

  it("tells the sample story: Inkwell down and one heartbeat failing", async () => {
    const { body } = (await get("/api/incidents")) as {
      body: { open: { monitorId: string; openingReason: string }[] };
    };
    expect(body.open.map(({ monitorId, openingReason }) => [monitorId, openingReason])).toEqual(
      expect.arrayContaining([
        ["inkwell", "network_error"],
        ["nightly-import", "reported_failure"],
      ]),
    );
    expect(body.open).toHaveLength(2);
  });

  it("monitors with alert email set up, as a production install", async () => {
    const { body } = (await get("/api/summary")) as {
      body: { environment: string; monitoring: string; scheduler: string };
    };
    expect(body).toMatchObject({
      environment: "production",
      monitoring: "enabled",
      scheduler: "healthy",
    });
  });

  it("shows the GitHub and Cloudflare connectors set up and read", async () => {
    const { body } = (await get("/api/system")) as {
      body: {
        connectors: {
          status: { app: string; lastReadAt: string | null } | null;
          cloudflare: { token: string; lastReadAt: string | null } | null;
        }[];
      };
    };
    const github = body.connectors.find((connector) => connector.status !== null)?.status;
    const cloudflare = body.connectors.find(
      (connector) => connector.cloudflare !== null,
    )?.cloudflare;
    expect(github?.app).toBe("on");
    expect(github?.lastReadAt).not.toBeNull();
    expect(cloudflare?.token).toBe("on");
    expect(cloudflare?.lastReadAt).not.toBeNull();
  });
});
