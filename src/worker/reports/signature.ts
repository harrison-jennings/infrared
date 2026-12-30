import { verifyHmacSha256Hex } from "../hooks/webhook";

/*
 * A report's signature: `Infrared-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`,
 * keyed by the reporter's key. The key itself never travels, and the signature binds the body to
 * its time, so a captured report can't be altered or replayed outside the window.
 */

export const SIGNATURE_HEADER = "Infrared-Signature";

/** How far a report's time may be from infrared's clock, either way. */
export const SIGNATURE_WINDOW_MS = 5 * 60_000;

export interface ReportSignature {
  /** Unix seconds, as signed. */
  t: number;
  /** The hex HMAC. */
  v1: string;
}

/** The header's parts, or null when it's missing or malformed. */
export function parseSignature(header: string | null): ReportSignature | null {
  if (header === null || header.length > 200) return null;
  let t: number | null = null;
  let v1: string | null = null;
  for (const part of header.split(",")) {
    const [name, value, ...rest] = part.trim().split("=");
    if (rest.length > 0 || value === undefined) return null;
    if (name === "t" && /^\d{1,12}$/.test(value) && t === null) t = Number(value);
    else if (name === "v1" && /^[0-9a-f]{64}$/i.test(value) && v1 === null) v1 = value;
    else return null;
  }
  return t === null || v1 === null ? null : { t, v1 };
}

/**
 * Which key signed the body: the current one, the previous one while a rotation is under way, or
 * neither. Both are checked in constant time; an empty key never matches.
 */
export async function signedWith(
  signature: ReportSignature,
  body: string,
  key: string,
  previous: string,
): Promise<"current" | "previous" | null> {
  const signed = `${String(signature.t)}.${body}`;
  const value = `v1=${signature.v1}`;
  if (await verifyHmacSha256Hex(key, signed, value, "v1=")) return "current";
  if (await verifyHmacSha256Hex(previous, signed, value, "v1=")) return "previous";
  return null;
}

/** Whether a signed time is inside the window around now. */
export function signedRecently(signature: ReportSignature, now: number): boolean {
  return Math.abs(now - signature.t * 1000) <= SIGNATURE_WINDOW_MS;
}
