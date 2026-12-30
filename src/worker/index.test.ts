import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const origin = "http://localhost";

describe("API routing", () => {
  it("reports application and database health without caching", async () => {
    const response = await exports.default.fetch(`${origin}/api/health`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({ status: "ok", database: "ok" });
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const response = await exports.default.fetch(`${origin}/api/does-not-exist`);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "not_found" });
  });
});
