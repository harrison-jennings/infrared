import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { IncidentDetail, IncidentsResponse, MonitorSummary } from "../../shared/api";
import { runCycle, toRunId } from "../monitor/cycle";
import { readAlertConfig } from "../notify/config";
import { deliverPendingNotifications } from "../notify/deliver";
import { RESEND_ENDPOINT } from "../notify/resend";
import { fakeDependencies } from "../test/fixtures";
import { topology } from "../topology";

const origin = "http://localhost";
const PROVIDER_MESSAGE_ID = "resend-message-id-should-stay-private";
const monitor = topology.monitors.find((candidate) => candidate.assertion.type === "exact");
if (monitor === undefined) throw new Error("Expected an exact-assertion monitor in the topology");

const alerts = readAlertConfig(env);
const recipients = alerts.ok ? alerts.config.recipients : [];

beforeAll(async () => {
  const { deps } = fakeDependencies({
    [monitor.url]: () => new Response("down", { status: 503 }),
    [RESEND_ENDPOINT]: () => Response.json({ id: PROVIDER_MESSAGE_ID }),
  });
  for (const minute of [0, 1]) {
    await runCycle(env.DB, [monitor], toRunId(Date.UTC(2026, 10, 21, 10, minute)), deps, {
      labels: recipients.map(() => null),
    });
  }
  await deliverPendingNotifications(env.DB, alerts, deps, { dailyCap: 100, timeZone: "UTC" });
});

describe("API responses", () => {
  it("expose notification delivery metadata for an incident", async () => {
    const list = await (
      await exports.default.fetch(`${origin}/api/incidents`)
    ).json<IncidentsResponse>();
    const [incident] = list.open;
    const detail = await (
      await exports.default.fetch(`${origin}/api/incidents/${incident?.id ?? ""}`)
    ).json<IncidentDetail>();

    expect(recipients.length).toBeGreaterThan(0);
    expect(detail.notifications.map((n) => [n.event, n.recipientSlot, n.status])).toEqual(
      recipients.map((_, slot) => ["opened", slot, "sent"]),
    );
  });

  it("never contain the Resend API key, recipient addresses or provider message IDs", async () => {
    const list = await (
      await exports.default.fetch(`${origin}/api/incidents`)
    ).json<IncidentsResponse>();
    const monitors = await (
      await exports.default.fetch(`${origin}/api/monitors`)
    ).json<MonitorSummary[]>();
    const paths = [
      "/api/health",
      "/api/summary",
      "/api/monitors",
      "/api/incidents",
      "/api/system",
      "/api/maintenance",
      ...monitors.flatMap((m) => [`/api/monitors/${m.id}`, `/api/monitors/${m.id}/checks`]),
      ...[...list.open, ...list.recovered].map((incident) => `/api/incidents/${incident.id}`),
    ];

    const forbidden = [
      env.RESEND_API_KEY,
      PROVIDER_MESSAGE_ID,
      ...recipients.map((recipient) => recipient.address),
    ];
    for (const path of paths) {
      const body = await (await exports.default.fetch(`${origin}${path}`)).text();
      for (const value of forbidden) {
        expect(body, `${path} must not expose a secret value`).not.toContain(value);
      }
    }
  });
});
