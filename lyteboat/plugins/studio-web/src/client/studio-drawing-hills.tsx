/**
 * The hills behind the two rivers: rounded outlines in four layers, each
 * filled from its summit down into the ground.
 * @module @lyteboat/studio-web/client/studio-drawing-hills
 */

/** From the farthest to the nearest: `far`, `main`, `mid`, `near`. */
export type StudioHillLayer = 'far' | 'main' | 'mid' | 'near'

/** One hill, in the drawing's px. */
export interface StudioHill {
  x: number
  baseY: number
  height: number
  left: number
  right: number
  /** How far the summit leans to one side. */
  lean: number
}

/** Share of the hill color at the summit and further down; the foot always fades into the ground. */
const HILL_FILLS: Readonly<Record<StudioHillLayer, readonly (readonly [offset: number, percent: number])[]>> = {
  far: [[0, 8]],
  mid: [[0, 17], [0.45, 8]],
  main: [[0, 24], [0.45, 11]],
  near: [[0, 31], [0.5, 15]],
}
const HILL_OUTLINES: Readonly<Record<StudioHillLayer, number>> = { far: 0, mid: 0.4, main: 0.55, near: 0.75 }
const HILL_LAYERS: readonly StudioHillLayer[] = ['far', 'main', 'mid', 'near']

/** Outline of one rounded hill, as a polygon's points; a shoulder on its left keeps it from looking like a bell. */
export function studioHillPoints(hill: StudioHill): string {
  const rise = (u: number): number => Math.abs(u) >= 1 ? 0 : hill.height * (
    (1 - Math.abs(u) ** 1.45) ** 1.5
    + 0.055 * Math.exp(-(((u + 0.52) / 0.13) ** 2))
    + 0.012 * Math.sin(u * 8 + hill.height) * (1 - Math.abs(u)) * Math.min(1, Math.abs(u) * 4)
  )
  return Array.from({ length: 61 }, (_, index) => {
    const u = -1 + index / 30
    const x = hill.x + (u < 0 ? hill.left : hill.right) * u + hill.lean * (1 - Math.abs(u))
    return `${x.toFixed(1)},${(hill.baseY - rise(u)).toFixed(1)}`
  }).join(' ')
}

/** Fills and outlines of every layer; {@link StudioHills} finds them by the same `id`. */
export function StudioHillGradients({ id }: { id: string }) {
  return (
    <defs>
      {HILL_LAYERS.map(layer => (
        <linearGradient id={`${id}-${layer}`} key={layer} x1="0" x2="0" y1="0" y2="1">
          {HILL_FILLS[layer].map(([offset, percent]) => (
            <stop key={offset} offset={offset} style={{ stopColor: `color-mix(in srgb, var(--overview-hill) ${String(percent)}%, var(--bg))` }} />
          ))}
          <stop className="overview-hill-foot" offset="0.95" />
        </linearGradient>
      ))}
      {HILL_LAYERS.map(layer => (
        <linearGradient id={`${id}-${layer}-line`} key={layer} x1="0" x2="0" y1="0" y2="1">
          <stop className="overview-hill-edge" offset="0" stopOpacity={HILL_OUTLINES[layer]} />
          <stop className="overview-hill-edge" offset="0.8" stopOpacity="0" />
        </linearGradient>
      ))}
    </defs>
  )
}

/** One layer's hills. */
export function StudioHills({ layer, id, hills }: { layer: StudioHillLayer; id: string; hills: readonly StudioHill[] }) {
  return hills.map(hill => (
    <polygon
      className="overview-hill"
      fill={`url(#${id}-${layer})`}
      key={hill.x}
      points={studioHillPoints(hill)}
      stroke={HILL_OUTLINES[layer] > 0 ? `url(#${id}-${layer}-line)` : undefined}
    />
  ))
}
