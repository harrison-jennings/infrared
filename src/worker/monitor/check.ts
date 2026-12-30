import { SAFEGUARDS } from "../../shared/budget";
import type { FailureReason } from "../../shared/api";
import type { Monitor } from "../../shared/topology";
import { evaluateAssertion } from "./assertion";

export const USER_AGENT = "infrared-monitor/1.0 (+https://infrared.harrisonjennings.au)";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface CheckResult {
  monitorId: string;
  outcome: "success" | "failure";
  failureReason: FailureReason | null;
  statusCode: number | null;
  latencyMs: number | null;
  /** Null when the assertion was not evaluated, for example on an unexpected status. */
  assertionPassed: boolean | null;
  finalHost: string | null;
  checkedAt: string;
}

export interface CheckDependencies {
  fetch: (input: URL, init: RequestInit) => Promise<Response>;
  now: () => number;
}

/** A failure the check classified itself, carrying the normalised reason. */
class CheckFailure extends Error {
  readonly reason: FailureReason;

  constructor(reason: FailureReason) {
    super(reason);
    this.reason = reason;
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Runs `operation`, classifying any error it throws as a timeout or a network error. */
async function network<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new CheckFailure(isTimeout(error) ? "timeout" : "network_error");
  }
}

/**
 * Checks one monitor: requests its URL with a hard timeout, follows at most a few HTTPS redirects,
 * reads no more of the body than the assertion needs (none for a status-only check) and evaluates
 * the assertion. Never throws and never retains the response body, headers or error details.
 */
export async function runCheck(monitor: Monitor, deps: CheckDependencies): Promise<CheckResult> {
  const started = deps.now();
  let statusCode: number | null = null;
  let finalHost: string | null = null;

  const result = (
    fields: Pick<CheckResult, "outcome" | "failureReason" | "assertionPassed">,
  ): CheckResult => ({
    monitorId: monitor.id,
    ...fields,
    statusCode,
    finalHost,
    latencyMs: statusCode === null ? null : Math.max(0, deps.now() - started),
    checkedAt: new Date(deps.now()).toISOString(),
  });

  try {
    const signal = AbortSignal.timeout(monitor.timeoutMs);
    let url = new URL(monitor.url);
    let response: Response;

    for (let redirects = 0; ; redirects++) {
      const target = url;
      response = await network(() =>
        deps.fetch(target, {
          method: monitor.method,
          redirect: "manual",
          signal,
          headers: { "User-Agent": USER_AGENT, Accept: "text/html, text/plain;q=0.9, */*;q=0.1" },
        }),
      );
      statusCode = response.status;
      finalHost = url.host;

      const location = response.headers.get("location");
      if (!REDIRECT_STATUSES.has(response.status) || location === null) break;

      await response.body?.cancel();
      if (redirects >= SAFEGUARDS.maxRedirects) throw new CheckFailure("redirect_limit");
      url = nextRedirect(url, location);
    }

    // A status-only check never reads the body.
    const assertion = monitor.assertion;
    const { body, truncated } =
      assertion.type === "status"
        ? await skipBody(response)
        : await network(() => readBody(response, assertion.maxBytes));
    const evaluation = await evaluateAssertion(monitor.assertion, {
      status: response.status,
      body,
      truncated,
    });

    if (evaluation.passed) {
      return result({
        outcome: "success",
        failureReason: null,
        // A status-only check has no content assertion to have passed.
        assertionPassed: assertion.type === "status" ? null : true,
      });
    }
    return result({
      outcome: "failure",
      failureReason: evaluation.reason,
      assertionPassed: evaluation.reason === "assertion_failed" ? false : null,
    });
  } catch (error) {
    const reason = error instanceof CheckFailure ? error.reason : "internal_error";
    if (reason === "timeout" || reason === "network_error") statusCode = null;
    return result({ outcome: "failure", failureReason: reason, assertionPassed: null });
  }
}

/** Resolves a redirect target, allowing only HTTPS (or plain HTTP when already on plain HTTP). */
function nextRedirect(current: URL, location: string): URL {
  let next: URL;
  try {
    next = new URL(location, current);
  } catch {
    throw new CheckFailure("unsafe_redirect");
  }
  const safe =
    next.protocol === "https:" || (next.protocol === "http:" && current.protocol === "http:");
  if (!safe || next.username !== "" || next.password !== "") {
    throw new CheckFailure("unsafe_redirect");
  }
  return next;
}

/**
 * Cancels the body unread, for a status-only check.
 */
async function skipBody(response: Response): Promise<{ body: Uint8Array; truncated: boolean }> {
  await response.body?.cancel();
  return { body: new Uint8Array(), truncated: false };
}

/**
 * Reads at most `maxBytes` from the start of the body, plus one byte to learn whether more remains,
 * then cancels the rest of the stream.
 */
async function readBody(
  response: Response,
  maxBytes: number,
): Promise<{ body: Uint8Array; truncated: boolean }> {
  if (response.body === null) return { body: new Uint8Array(0), truncated: false };

  // Workers types the response body loosely; fetch bodies are always byte streams.
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  // Only the bytes wanted are kept: a read that crosses the limit is copied up to it, so a site
  // sending large chunks can't make the check hold more than maxBytes + 1.
  const limit = maxBytes + 1;
  const chunks: Uint8Array[] = [];
  let kept = 0;
  let finished = false;
  try {
    while (kept < limit) {
      const next = await reader.read();
      if (next.done) {
        finished = true;
        break;
      }
      const room = limit - kept;
      const chunk = next.value.byteLength > room ? next.value.slice(0, room) : next.value;
      chunks.push(chunk);
      kept += chunk.byteLength;
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
  }

  const bytes = new Uint8Array(kept);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body: bytes.subarray(0, maxBytes), truncated: kept > maxBytes };
}
