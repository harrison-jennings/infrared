import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { handleResendWebhook, verifyWebhook } from "./resend";

const SECRET = (env as unknown as { RESEND_WEBHOOK_SECRET: string }).RESEND_WEBHOOK_SECRET;
const origin = "http://localhost";

/** Signs a body the way Resend (Svix) does. */
async function sign(body: string, timestamp: number, secret = SECRET, id = "msg_2QxYz") {
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (character) => character.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${id}.${String(timestamp)}.${body}`),
  );
  return new Headers({
    "svix-id": id,
    "svix-timestamp": String(timestamp),
    "svix-signature": `v1,${btoa(String.fromCharCode(...new Uint8Array(signature)))}`,
    "content-type": "application/json",
  });
}

const now = () => Math.floor(Date.now() / 1000);

function event(type: string, emailId = "re_email_1", createdAt = "2026-11-22T09:00:05.000Z") {
  return JSON.stringify({
    type,
    created_at: createdAt,
    data: { email_id: emailId, to: ["someone@example.com"], subject: "Down: Site" },
  });
}

async function post(body: string, headers?: Headers) {
  return exports.default.fetch(`${origin}/hooks/resend`, {
    method: "POST",
    headers: headers ?? (await sign(body, now())),
    body,
  });
}

async function row() {
  return env.DB.prepare(
    "SELECT delivered_at, opened_at, bounced_at FROM notification_log WHERE id = 'n1'",
  ).first<{ delivered_at: string | null; opened_at: string | null; bounced_at: string | null }>();
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notification_log"),
    env.DB.prepare(
      `INSERT INTO notification_log (id, incident_id, event_type, recipient_slot, status, attempts,
         created_at, attempted_at, sent_at, provider_message_id)
       VALUES ('n1', 'incident', 'opened', 0, 'sent', 1, '2026-11-22T09:00:00Z',
         '2026-11-22T09:00:01Z', '2026-11-22T09:00:01Z', 're_email_1')`,
    ),
  ]);
});

describe("verifyWebhook", () => {
  it("accepts a correctly signed request and rejects any tampering", async () => {
    const body = event("email.delivered");
    const headers = await sign(body, now());
    expect(await verifyWebhook(SECRET, headers, body, now())).toBe(true);
    expect(await verifyWebhook(SECRET, headers, `${body} `, now())).toBe(false);
    expect(await verifyWebhook("whsec_b3RoZXIta2V5", headers, body, now())).toBe(false);
  });

  it("rejects old or future timestamps, to stop replays", async () => {
    const body = event("email.delivered");
    const stale = await sign(body, now() - 6 * 60);
    expect(await verifyWebhook(SECRET, stale, body, now())).toBe(false);
    const future = await sign(body, now() + 6 * 60);
    expect(await verifyWebhook(SECRET, future, body, now())).toBe(false);
  });

  it("rejects missing headers and accepts any matching signature in the list", async () => {
    const body = event("email.delivered");
    expect(await verifyWebhook(SECRET, new Headers(), body, now())).toBe(false);
    const headers = await sign(body, now());
    headers.set("svix-signature", `v1,bm90LWl0 ${headers.get("svix-signature") ?? ""}`);
    expect(await verifyWebhook(SECRET, headers, body, now())).toBe(true);
  });
});

describe("POST /hooks/resend", () => {
  it("records delivery, then the first open, each once", async () => {
    expect((await post(event("email.delivered"))).status).toBe(204);
    expect(await row()).toEqual({
      delivered_at: "2026-11-22T09:00:05.000Z",
      opened_at: null,
      bounced_at: null,
    });

    await post(event("email.opened", "re_email_1", "2026-11-22T09:04:00.000Z"));
    await post(event("email.opened", "re_email_1", "2026-11-22T10:30:00.000Z"));
    await post(event("email.delivered", "re_email_1", "2026-11-22T11:00:00.000Z"));
    expect(await row()).toEqual({
      delivered_at: "2026-11-22T09:00:05.000Z",
      opened_at: "2026-11-22T09:04:00.000Z",
      bounced_at: null,
    });
  });

  it("treats an open as delivery when the open arrives first", async () => {
    await post(event("email.opened"));
    expect(await row()).toMatchObject({
      delivered_at: "2026-11-22T09:00:05.000Z",
      opened_at: "2026-11-22T09:00:05.000Z",
    });
  });

  it("records a bounce", async () => {
    await post(event("email.bounced"));
    expect(await row()).toMatchObject({ bounced_at: "2026-11-22T09:00:05.000Z" });
  });

  it("acknowledges other events and unknown emails without changing anything", async () => {
    expect((await post(event("email.clicked"))).status).toBe(204);
    expect((await post(event("email.delivered", "re_someone_else"))).status).toBe(204);
    expect(await row()).toEqual({ delivered_at: null, opened_at: null, bounced_at: null });
  });

  it("refuses unsigned or badly signed requests, and anything but POST", async () => {
    const body = event("email.delivered");
    expect((await post(body, new Headers())).status).toBe(401);
    expect((await post(body, await sign(body, now(), "whsec_b3RoZXIta2V5"))).status).toBe(401);
    expect((await exports.default.fetch(`${origin}/hooks/resend`)).status).toBe(405);
    expect(await row()).toEqual({ delivered_at: null, opened_at: null, bounced_at: null });
  });

  it("refuses an oversized body before reading it", async () => {
    const body = "x".repeat(70 * 1024);
    expect((await post(body)).status).toBe(413);
  });

  it("doesn't exist until its signing secret is set", async () => {
    const body = event("email.delivered");
    const response = await handleResendWebhook(
      new Request(`${origin}/hooks/resend`, {
        method: "POST",
        body,
        headers: await sign(body, now()),
      }),
      "",
      env.DB,
      Date.now(),
    );
    expect(response.status).toBe(404);
  });
});
