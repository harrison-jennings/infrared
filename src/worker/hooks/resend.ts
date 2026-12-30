import { type DeliveryEvent, recordDeliveryEvent } from "../db/notifications";
import { readWebhookBody } from "./webhook";

/**
 * The Resend webhook's signing secret, or "" when it isn't set (as in Previews). It's an optional
 * secret, so it isn't part of the generated Env type.
 */
export function webhookSecret(env: Env): string {
  const value: unknown = (env as unknown as Record<string, unknown>).RESEND_WEBHOOK_SECRET;
  return typeof value === "string" ? value.trim() : "";
}

/** Resend's webhook bodies are small; anything larger isn't one. */
const MAX_BODY_BYTES = 64 * 1024;

/** How far a webhook's timestamp may be from now, to stop old signed requests being replayed. */
const TOLERANCE_SECONDS = 5 * 60;

const EVENTS: Record<string, DeliveryEvent | undefined> = {
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.bounced": "bounced",
};

function base64Bytes(value: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Verifies a webhook signed the way Resend signs them (Svix): an HMAC-SHA256, keyed by the
 * `whsec_` secret, over `<id>.<timestamp>.<body>`, sent base64-encoded in `svix-signature` as one
 * or more space-separated `v1,<signature>` entries. Checking uses `crypto.subtle.verify`, which
 * compares in constant time. Never throws.
 */
export async function verifyWebhook(
  secret: string,
  headers: Headers,
  body: string,
  nowSeconds: number,
): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (id === null || timestamp === null || signatures === null) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false;

  const keyBytes = base64Bytes(secret.replace(/^whsec_/, ""));
  if (keyBytes === null || keyBytes.length === 0) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const entry of signatures.split(" ")) {
    const [version, signature] = entry.split(",");
    if (version !== "v1" || signature === undefined) continue;
    const bytes = base64Bytes(signature);
    if (bytes !== null && (await crypto.subtle.verify("HMAC", key, bytes, signed))) return true;
  }
  return false;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

/**
 * Receives Resend's delivery events: delivered, opened and bounced. The request must carry a valid
 * signature for `RESEND_WEBHOOK_SECRET`; without the secret the endpoint doesn't exist. The body
 * includes recipient addresses, so it's never stored or logged: only the event and Resend's email
 * ID are used, to mark the matching notification.
 */
export async function handleResendWebhook(
  request: Request,
  secret: string,
  db: D1Database,
  now: number,
): Promise<Response> {
  if (secret === "") return new Response(null, { status: 404 });
  const read = await readWebhookBody(request, MAX_BODY_BYTES);
  if ("response" in read) return read.response;
  const { body } = read;
  if (!(await verifyWebhook(secret, request.headers, body, Math.floor(now / 1000)))) {
    return new Response(null, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  const record = typeof payload === "object" && payload !== null ? payload : {};
  const type = (record as { type?: unknown }).type;
  const data = (record as { data?: unknown }).data;
  const emailId =
    typeof data === "object" && data !== null ? (data as { email_id?: unknown }).email_id : null;
  const event = typeof type === "string" ? EVENTS[type] : undefined;

  // Other events (sent, delayed, clicked and so on) are acknowledged and ignored.
  if (event === undefined || typeof emailId !== "string" || emailId === "") {
    return new Response(null, { status: 204 });
  }
  const at =
    isoOrNull((record as { created_at?: unknown }).created_at) ?? new Date(now).toISOString();
  const results = await db.batch(recordDeliveryEvent(db, emailId, event, at));
  console.log(
    JSON.stringify({
      event: "email_delivery_event",
      type: event,
      matched: results.some((result) => result.meta.changes > 0),
    }),
  );
  return new Response(null, { status: 204 });
}
