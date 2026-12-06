/**
 * Percentiles for the latency report.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13 · blueprint §6 (targets must be measured and stated with their percentile)
 */

/** Nearest-rank percentile (p in 0..100) of a non-empty list. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export interface Summary {
  count: number;
  p50: number | null;
  p95: number | null;
  max: number | null;
}

export function summarize(values: number[]): Summary {
  if (values.length === 0) return { count: 0, p50: null, p95: null, max: null };
  return { count: values.length, p50: percentile(values, 50), p95: percentile(values, 95), max: Math.max(...values) };
}
