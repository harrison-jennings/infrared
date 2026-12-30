import type { CheckRecord, FailureReason } from "../shared/api";
import type { RuntimeState } from "../shared/state";
import type { Assertion } from "../shared/topology";

export const STATE_LABELS: Record<RuntimeState, string> = {
  operational: "Operational",
  suspect: "Suspect",
  degraded: "Degraded",
  outage: "Outage",
  maintenance: "Maintenance",
  unknown: "Unknown",
};

export const REASON_LABELS: Record<FailureReason, string> = {
  timeout: "Timed out",
  network_error: "Network error",
  unexpected_status: "Unexpected status",
  assertion_failed: "Content check failed",
  redirect_limit: "Too many redirects",
  unsafe_redirect: "Unsafe redirect",
  internal_error: "Internal error",
  missed: "Didn’t report",
  reported_failure: "Reported a failure",
};

/** For example "just now", "45 s ago", "12 min ago", "3 h ago" or "2 d ago". */
export function formatRelative(iso: string, now: number): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${String(seconds)} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} h ago`;
  return `${String(Math.floor(hours / 24))} d ago`;
}

/** For example "45 s", "12 min", "3 h 5 min" or "2 d 4 h". */
export function formatDuration(fromIso: string, toIso: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (seconds < 60) return `${String(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} h ${String(minutes % 60)} min`;
  return `${String(Math.floor(hours / 24))} d ${String(hours % 24)} h`;
}

const DATE_TIME = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** Local date and time, for example "21 Nov, 7:15 pm". */
export function formatDateTime(iso: string): string {
  return DATE_TIME.format(new Date(iso));
}

export function formatLatency(ms: number | null): string {
  return ms === null ? "—" : `${String(ms)} ms`;
}

export function describeAssertion(assertion: Assertion): string {
  if (assertion.type === "status") return "Any 2xx status. The page's content isn't checked.";
  if (assertion.type === "exact") {
    return `Status ${String(assertion.expectedStatus)} and body "${assertion.value}"`;
  }
  const target =
    assertion.attribute === null
      ? `${assertion.selector} text`
      : `${assertion.selector} ${assertion.attribute}`;
  const comparison = assertion.comparison === "equals" ? "equals" : "ends with";
  return `2xx status and ${target} ${comparison} "${assertion.value}"`;
}

export interface CheckStats {
  total: number;
  failures: number;
  /** Percentage of successful checks with one decimal place, or null when there are no checks. */
  uptime: number | null;
  medianLatency: number | null;
}

export function checkStats(checks: readonly CheckRecord[]): CheckStats {
  const failures = checks.filter((check) => check.outcome === "failure").length;
  const latencies = checks
    .flatMap((check) =>
      check.outcome === "success" && check.latencyMs !== null ? [check.latencyMs] : [],
    )
    .sort((a, b) => a - b);
  const middle = Math.floor(latencies.length / 2);
  const medianLatency =
    latencies.length === 0
      ? null
      : latencies.length % 2 === 1
        ? (latencies[middle] ?? null)
        : Math.round(((latencies[middle - 1] ?? 0) + (latencies[middle] ?? 0)) / 2);
  return {
    total: checks.length,
    failures,
    uptime:
      checks.length === 0
        ? null
        : Math.floor(((checks.length - failures) / checks.length) * 1000) / 10,
    medianLatency,
  };
}

/** Explains a check result in a few words, for tables and timelines. */
export function describeCheck(
  check: Pick<CheckRecord, "outcome" | "failureReason" | "statusCode">,
): string {
  if (check.outcome === "success") return "Passed";
  const reason = check.failureReason === null ? "Failed" : REASON_LABELS[check.failureReason];
  return check.statusCode === null ? reason : `${reason} (${String(check.statusCode)})`;
}

/** What a check got back, in a sentence: "HTTP 200 in 182 ms from example.com". */
export function describeResponse(
  check: Omit<CheckRecord, "runId" | "checkedAt">,
  timeoutSeconds: number,
): string {
  if (check.failureReason === "timeout") {
    return `No response within ${String(timeoutSeconds)} seconds`;
  }
  if (check.failureReason === "network_error") return "The connection failed before any response";
  if (check.failureReason === "assertion_failed") {
    return `HTTP ${String(check.statusCode ?? "")}, but the page no longer passes its content check`;
  }
  const parts = [
    check.statusCode === null ? null : `HTTP ${String(check.statusCode)}`,
    check.latencyMs === null ? null : `in ${String(check.latencyMs)} ms`,
    check.finalHost === null ? null : `from ${check.finalHost}`,
  ].filter((part) => part !== null);
  return parts.length === 0 ? describeCheck(check) : parts.join(" ");
}
