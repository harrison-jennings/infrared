import { describe, expect, it } from "vitest";
import { addSummaries, emptySummary, estimateQuantile, summarise } from "./latency";

describe("latency summaries", () => {
  it("counts passing checks into bands and tracks the slowest", () => {
    const summary = summarise([20, 120, 130, 5000]);
    expect(summary.bands).toEqual([1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    expect(summary.max).toBe(5000);
  });

  it("adds summaries together exactly", () => {
    const merged = addSummaries(summarise([20, 120]), summarise([130, 900]));
    expect(merged).toEqual(summarise([20, 120, 130, 900]));
    expect(addSummaries(emptySummary(), emptySummary()).max).toBeNull();
  });

  it("estimates quantiles within the band the true value sits in", () => {
    const latencies = [110, 120, 130, 140, 160, 170, 180, 190, 210, 900];
    const summary = summarise(latencies);
    const median = estimateQuantile(summary, 0.5) ?? 0;
    expect(median).toBeGreaterThan(100);
    expect(median).toBeLessThanOrEqual(200);
    const p95 = estimateQuantile(summary, 0.95) ?? 0;
    expect(p95).toBeGreaterThan(800);
    expect(p95).toBeLessThanOrEqual(900);
  });

  it("caps the slowest band at the slowest check", () => {
    expect(estimateQuantile(summarise([9000, 9000]), 0.95)).toBeLessThanOrEqual(9000);
  });

  it("has no estimate without passing checks", () => {
    expect(estimateQuantile(emptySummary(), 0.5)).toBeNull();
  });
});
