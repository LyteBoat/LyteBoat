/**
 * The curve both rivers follow.
 * @module @lyteboat/studio-web/client/studio-drawing-curve
 */

/** A place in a drawing, in px. */
export type StudioDrawingPoint = readonly [x: number, y: number]

/**
 * A Catmull-Rom curve through every bend.
 * @param bends - at least one.
 * @param samples - the points between two bends.
 * @returns the curve as points close enough together to read as one, the last bend included.
 */
export function studioDrawingCurve(bends: readonly StudioDrawingPoint[], samples: number): StudioDrawingPoint[] {
  const curve: StudioDrawingPoint[] = []
  bends.slice(0, -1).forEach((b, span) => {
    const c = bends[span + 1] ?? b
    const a = bends[span - 1] ?? b
    const d = bends[span + 2] ?? c
    for (let step = 0; step < samples; step += 1) {
      const t = step / samples
      const along = (axis: 0 | 1): number => 0.5 * (
        2 * b[axis] + (c[axis] - a[axis]) * t
        + (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2
        + (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3
      )
      curve.push([along(0), along(1)])
    }
  })
  return [...curve, ...bends.slice(-1)]
}
