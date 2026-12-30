import { type ReactNode, useState } from "react";
import { MANUAL_CHECK_INTERVAL_SECONDS, type ManualCheckResponse } from "../../shared/api";
import { postJson, useNow } from "../api";
import { StateIcon } from "../components/StateIcon";
import { RelativeTime } from "../components/Time";
import { describeResponse } from "../format";
import { type CheckContext, describeManualCheck } from "./manual-check";

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "done"; check: ManualCheckResponse["check"]; until: number }
  | { kind: "limited"; until: number }
  | { kind: "error"; message: string };

/** What an on-demand check came back with, ready for a page to show. */
export type CheckOutcome =
  | {
      kind: "result";
      tone: "operational" | "outage";
      headline: string;
      detail: string;
      note: string | null;
      checkedAt: string;
    }
  | { kind: "message"; text: string };

/**
 * "Check again now": runs one check on demand. The result isn't stored, so it never opens or closes
 * an incident; the button then waits out the API's 30-second limit with a countdown. Returns the
 * button, the outcome for the page to show where it fits, and a hidden announcement so screen
 * readers hear the result wherever it's shown.
 */
export function useManualCheck(
  monitorId: string,
  context: CheckContext,
): { button: ReactNode; outcome: CheckOutcome | null; announcement: ReactNode } {
  const now = useNow(1000);
  // Kept with the monitor it belongs to, so moving to another monitor starts afresh.
  const [entry, setEntry] = useState<{ monitorId: string; state: State }>({
    monitorId,
    state: { kind: "idle" },
  });
  const state: State = entry.monitorId === monitorId ? entry.state : { kind: "idle" };
  const setState = (next: State) => {
    setEntry({ monitorId, state: next });
  };
  const until = state.kind === "done" || state.kind === "limited" ? state.until : 0;
  // The page clock ticks once a second, so cap the countdown at the interval it can't exceed.
  const wait = Math.min(
    MANUAL_CHECK_INTERVAL_SECONDS,
    Math.max(0, Math.ceil((until - now) / 1000)),
  );

  async function check() {
    setState({ kind: "checking" });
    const result = await postJson<ManualCheckResponse>(
      `/api/monitors/${encodeURIComponent(monitorId)}/check`,
    );
    if (result.ok) {
      setState({
        kind: "done",
        check: result.data.check,
        until: Date.now() + MANUAL_CHECK_INTERVAL_SECONDS * 1000,
      });
    } else if (result.error === "rate_limited") {
      setState({
        kind: "limited",
        until: Date.now() + (result.retryAfterSeconds ?? MANUAL_CHECK_INTERVAL_SECONDS) * 1000,
      });
    } else {
      setState({
        kind: "error",
        message:
          result.error === "unauthorized"
            ? "Your session has expired. Reload the page to sign in again."
            : "Couldn't run the check. Try again in a moment.",
      });
    }
  }

  let outcome: CheckOutcome | null = null;
  if (state.kind === "done") {
    outcome = {
      kind: "result",
      ...describeManualCheck(state.check, context),
      detail: describeResponse(state.check, Math.round(context.timeoutMs / 1000)),
      checkedAt: state.check.checkedAt,
    };
  } else if (state.kind === "limited") {
    outcome = { kind: "message", text: "Already checked in the last 30 seconds." };
  } else if (state.kind === "error") {
    outcome = { kind: "message", text: state.message };
  }

  const busy = state.kind === "checking";
  return {
    button: (
      <button
        type="button"
        className="button button-small"
        disabled={busy || wait > 0}
        onClick={() => {
          void check();
        }}
      >
        {busy ? "Checking…" : wait > 0 ? `Check again in ${String(wait)} s` : "Check again now"}
      </button>
    ),
    outcome,
    announcement: (
      <span className="visually-hidden" role="status" aria-live="polite">
        {outcome === null
          ? ""
          : outcome.kind === "message"
            ? outcome.text
            : [outcome.headline, outcome.detail, outcome.note].filter(Boolean).join(". ")}
      </span>
    ),
  };
}

function ResultText({
  outcome,
  withHost = true,
}: {
  outcome: Extract<CheckOutcome, { kind: "result" }>;
  withHost?: boolean;
}) {
  return (
    <>
      <StateIcon tone={outcome.tone} />
      <strong>{outcome.headline}</strong> ·{" "}
      {withHost ? outcome.detail : outcome.detail.replace(/ from \S+$/, "")}
    </>
  );
}

/** On an incident: a "Your check" row in "What infrared saw". Goes inside its <dl>. */
export function CheckResultRow({ outcome }: { outcome: CheckOutcome | null }) {
  if (outcome === null) return null;
  return (
    <>
      <dt className="check-row-label">Your check</dt>
      <dd className="check-row" data-tone={outcome.kind === "result" ? outcome.tone : undefined}>
        {outcome.kind === "message" ? (
          outcome.text
        ) : (
          <>
            <span className="check-row-result">
              <ResultText outcome={outcome} /> · <RelativeTime iso={outcome.checkedAt} />
            </span>
            {outcome.note === null ? null : <span className="check-row-note">{outcome.note}</span>}
          </>
        )}
      </dd>
    </>
  );
}

/** On a monitor: replaces "Last check …" in the header line. */
export function CheckResultLine({
  outcome,
}: {
  outcome: Extract<CheckOutcome, { kind: "result" }>;
}) {
  return (
    <span className="check-line" data-tone={outcome.tone}>
      Your check <RelativeTime iso={outcome.checkedAt} />:{" "}
      <ResultText outcome={outcome} withHost={false} />
      {outcome.note === null ? null : <span className="check-line-note">. {outcome.note}</span>}
    </span>
  );
}
