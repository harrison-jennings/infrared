import { useEffect, useRef } from "react";
import { useSummary } from "../summary";

/**
 * Calls `reload` whenever a new monitoring cycle completes, but no more often than every
 * `minIntervalMs`, so a view refreshes with the data rather than on a timer of its own.
 */
export function useCycleReload(reload: () => void, minIntervalMs = 0): void {
  const cycle = useSummary().data?.lastCycle?.runId;
  const seen = useRef<string | undefined>(undefined);
  const lastReload = useRef(0);
  useEffect(() => {
    if (cycle === undefined) return;
    const now = Date.now();
    if (
      seen.current !== undefined &&
      seen.current !== cycle &&
      now - lastReload.current >= minIntervalMs
    ) {
      lastReload.current = now;
      reload();
    }
    if (lastReload.current === 0) lastReload.current = now;
    seen.current = cycle;
  }, [cycle, reload, minIntervalMs]);
}
