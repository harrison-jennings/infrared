/**
 * Response-time summaries that can be added together: counts of passing checks by latency band.
 * Fifteen-minute rollups store one, longer windows add them up, and medians and 95th percentiles are
 * estimated from the bands. Estimates fall within the band the true value sits in.
 */

/** Upper bounds of each latency band, in milliseconds. A last band holds everything slower. */
export const LATENCY_BANDS = [50, 100, 150, 200, 300, 400, 600, 800, 1200, 2000, 4000] as const;

/** Column names for each band in check_rollups, then the band for anything slower. */
export const BAND_COLUMNS = [...LATENCY_BANDS.map((bound) => `h_${String(bound)}`), "h_over"];

export interface LatencySummary {
  /** Passing checks per band, one more entry than LATENCY_BANDS. */
  bands: number[];
  /** The slowest passing check, which bounds the last band. */
  max: number | null;
}

export function emptySummary(): LatencySummary {
  return { bands: BAND_COLUMNS.map(() => 0), max: null };
}

export function addSummaries(into: LatencySummary, from: LatencySummary): LatencySummary {
  return {
    bands: into.bands.map((count, index) => count + (from.bands[index] ?? 0)),
    max: into.max === null ? from.max : from.max === null ? into.max : Math.max(into.max, from.max),
  };
}

export function summarise(latencies: readonly number[]): LatencySummary {
  const summary = emptySummary();
  for (const latency of latencies) {
    const band = LATENCY_BANDS.findIndex((bound) => latency <= bound);
    const index = band === -1 ? LATENCY_BANDS.length : band;
    summary.bands[index] = (summary.bands[index] ?? 0) + 1;
    summary.max = summary.max === null ? latency : Math.max(summary.max, latency);
  }
  return summary;
}

/**
 * The latency at quantile `q` (0.5 for the median), interpolated within the band it falls in, or
 * null when there are no passing checks.
 */
export function estimateQuantile(summary: LatencySummary, q: number): number | null {
  const total = summary.bands.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const rank = q * total;
  let seen = 0;
  for (let index = 0; index < summary.bands.length; index += 1) {
    const count = summary.bands[index] ?? 0;
    if (count === 0) continue;
    if (seen + count >= rank) {
      const lower = index === 0 ? 0 : (LATENCY_BANDS[index - 1] ?? 0);
      const upper = LATENCY_BANDS[index] ?? summary.max ?? lower;
      const ceiling = summary.max === null ? upper : Math.min(upper, summary.max);
      const within = count === 0 ? 0 : (rank - seen) / count;
      return Math.round(lower + (Math.max(ceiling, lower) - lower) * within);
    }
    seen += count;
  }
  return summary.max;
}
