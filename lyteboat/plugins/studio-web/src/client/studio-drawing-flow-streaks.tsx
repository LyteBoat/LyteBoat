/**
 * Short streaks of water moving along a path. Only `offset-distance` and
 * opacity change, so nothing is laid out again.
 * @module @lyteboat/studio-web/client/studio-drawing-flow-streaks
 */

/**
 * @param path - the path's `d`.
 * @param length - the length of one streak in px.
 * @param duration - the seconds one streak takes from end to end.
 * @param phase - shifts the streaks, as a share of the gap between two of them.
 */
export function StudioFlowStreaks({ path, length, duration, count = 1, phase = 0, className }: {
  path: string
  length: number
  duration: number
  count?: number
  phase?: number
  className: string
}) {
  return Array.from({ length: count }, (_, index) => {
    const timing = { animationDuration: `${String(duration)}s`, animationDelay: `${(-(index + phase) * duration / count).toFixed(2)}s` }
    return (
      <g className={`overview-travel ${className}`} key={index} style={{ offsetPath: `path('${path}')`, offsetRotate: 'auto', ...timing }}>
        <path className="overview-streak" d={`M${String(-length)} 0H0`} style={timing} />
      </g>
    )
  })
}
