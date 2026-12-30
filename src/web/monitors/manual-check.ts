import type { ManualCheckResponse } from "../../shared/api";

/** What the page knows about the monitor, so the result can say what it means for incidents. */
export interface CheckContext {
  timeoutMs: number;
  incidentOpen: boolean;
  failuresToOpen: number;
  successesToRecover: number;
}

const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

/** "two automated checks", or "the next automated check" for a policy of one. */
function automatedChecks(count: number): string {
  return count === 1
    ? "the next automated check"
    : `${NUMBER_WORDS[count] ?? String(count)} automated checks`;
}

/**
 * The headline and, where it helps, a note on what the result means for incidents. A check on
 * demand never opens or closes one: only automated checks do, by the monitor's policy.
 */
export function describeManualCheck(
  check: ManualCheckResponse["check"],
  context: CheckContext,
): { tone: "operational" | "outage"; headline: string; note: string | null } {
  if (check.outcome === "success") {
    return context.incidentOpen
      ? {
          tone: "operational",
          headline: "Responding now",
          note: `The incident stays open until ${automatedChecks(context.successesToRecover)} ${
            context.successesToRecover === 1 ? "passes" : "pass"
          }.`,
        }
      : { tone: "operational", headline: "Responding normally", note: null };
  }
  const headline =
    check.failureReason === "assertion_failed"
      ? "Wrong content"
      : context.incidentOpen
        ? "Still failing"
        : "Failing right now";
  return {
    tone: "outage",
    headline,
    note: context.incidentOpen
      ? null
      : `An incident opens if ${automatedChecks(context.failuresToOpen)} ${
          context.failuresToOpen === 1 ? "fails" : "fail"
        }.`,
  };
}
