import { readCapped } from "../connectors/status/feeds";

/**
 * What every connector's webhook does before it reads a payload: POST only, a
 * capped body, a signature checked in constant time before anything is parsed, and each delivery
 * handled once. A webhook whose secret isn't set doesn't exist (404).
 */

/**
 * The body, or the response to send instead: 405 for another method, 413 when it's too large, 400
 * when it breaks off. The cap holds while reading, so a body without a length, or with a false one,
 * is refused once it passes the cap, not read whole first.
 */
export async function readWebhookBody(
  request: Request,
  maxBytes: number,
): Promise<{ body: string } | { response: Response }> {
  if (request.method !== "POST") {
    return { response: new Response(null, { status: 405, headers: { Allow: "POST" } }) };
  }
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > maxBytes) return { response: new Response(null, { status: 413 }) };
  let body: string | null;
  try {
    body = await readCapped(request, maxBytes);
  } catch {
    return { response: new Response(null, { status: 400 }) };
  }
  if (body === null) return { response: new Response(null, { status: 413 }) };
  return { body };
}

function hexBytes(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Checks a hex HMAC-SHA256 of the body keyed by the secret, such as GitHub's
 * `X-Hub-Signature-256: sha256=<hex>`. `crypto.subtle.verify` compares in constant time. Never
 * throws.
 */
export async function verifyHmacSha256Hex(
  secret: string,
  body: string,
  signature: string | null,
  prefix: string,
): Promise<boolean> {
  if (secret === "" || !signature?.startsWith(prefix)) return false;
  const bytes = hexBytes(signature.slice(prefix.length));
  if (bytes?.length !== 32) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(body));
}

/**
 * Records a delivery by its source's own ID. False when it was already handled, so a redelivery
 * changes nothing.
 */
export async function firstDelivery(
  db: D1Database,
  source: string,
  id: string,
  at: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO webhook_deliveries (source, id, received_at) VALUES (?, ?, ?)
       ON CONFLICT (source, id) DO NOTHING`,
    )
    .bind(source, id, at)
    .run();
  return result.meta.changes > 0;
}

/** Forgets a delivery recorded by `firstDelivery` whose handling failed, so it can be sent again. */
export async function forgetDelivery(db: D1Database, source: string, id: string): Promise<void> {
  await db
    .prepare(`DELETE FROM webhook_deliveries WHERE source = ? AND id = ?`)
    .bind(source, id)
    .run();
}
