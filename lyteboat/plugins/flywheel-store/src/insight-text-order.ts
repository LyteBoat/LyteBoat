/**
 * The order the statistics break ties in: by code unit, so a list reads the
 * same on every host and under every locale.
 * @module @lyteboat/flywheel-store/insight-text-order
 */

/**
 * @param a - a text.
 * @param b - another.
 * @returns their order by code unit, the same on every host, as a sort wants it.
 */
export function compareFlywheelText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
