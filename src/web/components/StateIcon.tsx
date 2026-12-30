import type { IconTone } from "./tones";

export type { IconTone };

/**
 * The shape for each state, so state never relies on colour alone: a tick for operational, a half
 * disc for suspect (a monitor's unconfirmed failure), an exclamation mark for an attached item that
 * needs attention (a late job, a draft pull request), a warning triangle for outage, two bars for
 * maintenance and anything paused, and a dashed ring for anything not
 * checked or not monitored. Delivery runs add a cross for failed, a turning arc for running (still
 * under reduced motion), a clock for queued, a slashed circle for cancelled or skipped, a commit
 * for a commit with no verdict, and a dashed ring with a hand for a connector that hasn't read.
 * It takes its colour from the surrounding text.
 */
export function StateIcon({
  tone,
  className = "state-icon",
}: {
  tone: IconTone;
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tone === "operational" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M5.3 8.2l1.8 1.8 3.6-3.9" />
        </>
      ) : tone === "suspect" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor" stroke="none" />
        </>
      ) : tone === "attention" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M8 4.7v4.1M8 11.2v.05" strokeWidth="1.8" />
        </>
      ) : tone === "outage" ? (
        <>
          <path d="M8 2.1l6.3 11.2H1.7z" />
          <path d="M8 6.6v3.1M8 11.5v.05" />
        </>
      ) : tone === "failed" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" />
        </>
      ) : tone === "running" ? (
        <>
          <circle cx="8" cy="8" r="6.25" opacity="0.28" />
          <path className="si-turn" d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25" />
        </>
      ) : tone === "queued" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M8 4.8v3.4l2.2 1.4" />
        </>
      ) : tone === "cancelled" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M3.6 12.4l8.8-8.8" />
        </>
      ) : tone === "commit" ? (
        <>
          <circle cx="8" cy="8" r="2.6" />
          <path d="M1.5 8h3.9M10.6 8h3.9" />
        </>
      ) : tone === "stale" ? (
        <>
          <circle cx="8" cy="8" r="6.25" strokeDasharray="2.2 2.4" />
          <path d="M8 5v3.2" />
        </>
      ) : tone === "paused" || tone === "maintenance" ? (
        <>
          <circle cx="8" cy="8" r="6.25" />
          <path d="M6.4 5.6v4.8M9.6 5.6v4.8" />
        </>
      ) : (
        <circle cx="8" cy="8" r="6.25" strokeDasharray="2.2 2.4" />
      )}
    </svg>
  );
}
