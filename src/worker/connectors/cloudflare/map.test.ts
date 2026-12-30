import { describe, expect, it } from "vitest";
import { mapBindings, mapDeployments, mapSchedules, mapScriptNames } from "./map";

const VERSION = "8745f0c9-1111-4000-8000-000000000000";
const OLDER = "2c90d417-2222-4000-8000-000000000000";

describe("mapDeployments", () => {
  it("keeps when, how, what triggered it and its versions; never who made it or its message", () => {
    const records = mapDeployments(
      {
        deployments: [
          {
            id: "dep-1111-2222",
            created_on: "2026-11-29T08:10:00.123456Z",
            source: "dashboard",
            strategy: "percentage",
            author_email: "someone@example.com",
            annotations: { "workers/triggered_by": "rollback", "workers/message": "Back out" },
            versions: [
              { version_id: VERSION, percentage: 90 },
              { version_id: OLDER, percentage: 10 },
            ],
          },
        ],
      },
      "site-worker",
    );
    expect(records).toEqual([
      {
        id: "dep-1111-2222",
        node: "site-worker",
        createdAt: "2026-11-29T08:10:00.123Z",
        source: "dashboard",
        triggeredBy: "rollback",
        versions: [
          { version: VERSION, percent: 90 },
          { version: OLDER, percent: 10 },
        ],
      },
    ]);
    expect(JSON.stringify(records)).not.toContain("someone@example.com");
    expect(JSON.stringify(records)).not.toContain("Back out");
  });

  it("drops anything malformed rather than guessing", () => {
    expect(
      mapDeployments(
        {
          deployments: [
            { id: "../etc", created_on: "2026-11-29T08:10:00Z", versions: [] },
            { id: "dep-3333-4444", created_on: "not a date", versions: [] },
            {
              id: "dep-5555-6666",
              created_on: "2026-11-29T08:10:00Z",
              versions: [{ version_id: VERSION, percentage: 140 }],
            },
          ],
        },
        "n",
      ),
    ).toEqual([
      {
        id: "dep-5555-6666",
        node: "n",
        createdAt: "2026-11-29T08:10:00.000Z",
        source: null,
        triggeredBy: null,
        versions: [],
      },
    ]);
    expect(mapDeployments(null, "n")).toEqual([]);
  });
});

describe("mapBindings and mapSchedules", () => {
  it("keeps resource bindings by type and name only, and never secrets or variables", () => {
    const resources = mapBindings(
      {
        bindings: [
          { type: "d1", name: "DB", id: "uuid" },
          { type: "kv_namespace", name: "SNAPSHOT", namespace_id: "x" },
          { type: "workflow", name: "MONITOR_CYCLE" },
          { type: "durable_object_namespace", name: "ROOMS" },
          { type: "secret_text", name: "RESEND_API_KEY" },
          { type: "plain_text", name: "ALERT_FROM", text: "infrared <alerts@example.com>" },
          { type: "service", name: "AUTH" },
        ],
      },
      "worker",
    );
    expect(resources).toEqual([
      { node: "worker", type: "d1", name: "DB" },
      { node: "worker", type: "kv", name: "SNAPSHOT" },
      { node: "worker", type: "workflow", name: "MONITOR_CYCLE" },
      { node: "worker", type: "durable-object", name: "ROOMS" },
    ]);
    expect(JSON.stringify(resources)).not.toContain("RESEND_API_KEY");
    expect(JSON.stringify(resources)).not.toContain("alerts@example.com");
  });

  it("keeps cron schedules as written, and script names for the guard", () => {
    expect(
      mapSchedules({ schedules: [{ cron: "*/15 * * * *" }, { cron: "; rm" }] }, "worker"),
    ).toEqual([{ node: "worker", type: "schedule", name: "*/15 * * * *" }]);
    expect(mapScriptNames([{ id: "site" }, { id: "other" }, { nope: true }])).toEqual([
      "site",
      "other",
    ]);
  });
});
