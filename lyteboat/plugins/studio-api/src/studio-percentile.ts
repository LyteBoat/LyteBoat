/**
 * The percentile every Studio figure uses, nearest rank.
 * @module @lyteboat/studio-api/studio-percentile
 */

/** The nearest-rank percentile: the value at rank ⌈p·n⌉; null for no values. */
export function studioPercentile(values: readonly number[], percentile: number): number | null {
  if (values.length === 0) return null
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.max(0, Math.ceil(percentile * ordered.length) - 1)] ?? null
}
