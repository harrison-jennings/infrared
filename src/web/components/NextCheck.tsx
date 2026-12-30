import { useEffect } from "react";
import { useNow } from "../api";
import { useSummary } from "../summary";

const CYCLE_MS = 60_000;
const RING = 2 * Math.PI * 9;

/**
 * Counts down to the next monitoring cycle, estimated from when the last one finished. Once it is
 * due, the summary is refreshed every few seconds until the new cycle shows up, so the canvas updates
 * right after each round of checks. Hidden whenever monitoring isn't running normally; the banners
 * explain why.
 */
export function NextCheck() {
  const summary = useSummary();
  const now = useNow(1000);
  const data = summary.data;
  const cycle = data?.lastCycle ?? null;
  const running = data?.monitoring === "enabled" && data.scheduler === "healthy" && cycle !== null;
  const remaining = cycle === null ? CYCLE_MS : Date.parse(cycle.completedAt) + CYCLE_MS - now;
  // Once overdue by five seconds, ask again every ten.
  const retry = running && remaining < -5_000 ? Math.floor(-remaining / 10_000) : -1;
  const { reload } = summary;

  useEffect(() => {
    if (retry >= 0) reload();
  }, [retry, reload]);

  if (!running) return null;
  const progress = Math.min(1, Math.max(0, 1 - remaining / CYCLE_MS));
  return (
    <div className="next-check" role="status" aria-live="off">
      <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true">
        <circle className="track" cx="11" cy="11" r="9" fill="none" strokeWidth="2" />
        <circle
          className="progress"
          cx="11"
          cy="11"
          r="9"
          fill="none"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - progress)}
        />
      </svg>
      <span>
        {remaining > 0 ? `Next check in ${String(Math.ceil(remaining / 1000))} s` : "Checking…"}
      </span>
    </div>
  );
}
