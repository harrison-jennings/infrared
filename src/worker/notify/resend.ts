import { readCapped } from "../connectors/status/feeds";
import { USER_AGENT } from "../monitor/check";
import type { AlertMessage } from "./message";

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

const SEND_TIMEOUT_MS = 10_000;

export type SendOutcome =
  | { status: "sent"; messageId: string | null }
  /** A transient failure: the same request may be retried with the same idempotency key. */
  | { status: "retry"; code: string }
  /** A permanent failure: retrying the same request will not help. */
  | { status: "failed"; code: string };

export interface SendRequest {
  apiKey: string;
  from: string;
  to: string;
  message: AlertMessage;
  idempotencyKey: string;
}

type Fetch = (input: URL, init: RequestInit) => Promise<Response>;

const RETRYABLE_CONFLICTS = new Set(["concurrent_idempotent_requests", "resource_locked"]);
const QUOTA_ERRORS = new Set(["daily_quota_exceeded", "monthly_quota_exceeded"]);

/** Resend's answers are a few hundred bytes; anything past this is read no further. */
const MAX_ANSWER_BYTES = 16 * 1024;

function parsed(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Sends one email through the Resend API. Never throws, and never returns provider error text. */
export async function sendEmail(fetch: Fetch, request: SendRequest): Promise<SendOutcome> {
  let response: Response;
  try {
    response = await fetch(new URL(RESEND_ENDPOINT), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": request.idempotencyKey,
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({
        from: request.from,
        to: [request.to],
        subject: request.message.subject,
        html: request.message.html,
        text: request.message.text,
      }),
      // A redirect would carry the API key to another address, so it's an answer like any other.
      redirect: "manual",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { status: "retry", code: timedOut ? "timeout" : "network_error" };
  }

  const body = parsed(await readCapped(response, MAX_ANSWER_BYTES).catch(() => null));
  const field = (name: string): unknown =>
    typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;

  if (response.ok) {
    const id = field("id");
    return { status: "sent", messageId: typeof id === "string" ? id : null };
  }

  const name = field("name");
  const code =
    typeof name === "string" && /^[a-z0-9_]{1,64}$/.test(name)
      ? name
      : `http_${String(response.status)}`;
  const retryable =
    response.status >= 500 ||
    (response.status === 429 && !QUOTA_ERRORS.has(code)) ||
    (response.status === 409 && RETRYABLE_CONFLICTS.has(code));
  return retryable ? { status: "retry", code } : { status: "failed", code };
}
