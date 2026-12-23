/**
 * The login page's scene: the sail crosses ranges of domain peaks, and each
 * peak lights as the boat passes. It stands still, one peak lit, for whoever
 * asks the system for reduced motion.
 * @module @lyteboat/studio-web/client/studio-login-voyage
 */

import type { CSSProperties } from 'react'
import { LyteboatMarkIcon } from './studio-icons.tsx'

type VoyagePeak = readonly [x: number, height: number, halfWidth: number]

interface VoyageNode {
  x: number
  y: number
  /** The node lit in the still frame. */
  still?: true
}

type VoyageStyle = CSSProperties & {
  '--login-voyage-cycle': string
  '--login-voyage-from': string
  '--login-voyage-to': string
}

const WATER_Y = 300
const CYCLE_S = 30
const BOAT_FROM_X = -60
const BOAT_TO_X = 780
const BOAT_SCALE = 1.6
const BOAT_SIZE = 32 * BOAT_SCALE
// The flash keyframes switch on 1.2% into the cycle; start them that much early.
const FLASH_LEAD = 0.012

const FAR_PEAKS: readonly VoyagePeak[] = [
  [60, 150, 80], [150, 178, 70], [250, 122, 90], [335, 200, 70],
  [430, 140, 85], [520, 176, 70], [610, 128, 80], [690, 166, 70],
]
const MID_PEAKS: readonly VoyagePeak[] = [
  [30, 112, 70], [130, 92, 60], [215, 70, 66], [480, 78, 60], [565, 112, 70], [655, 96, 66],
]
const NEAR_LEFT_PEAKS: readonly VoyagePeak[] = [[-10, 232, 110], [78, 150, 56]]
const NEAR_RIGHT_PEAKS: readonly VoyagePeak[] = [[730, 246, 100], [648, 140, 52]]

const NODES = {
  far1: { x: 150, y: WATER_Y - 178 },
  far2: { x: 335, y: WATER_Y - 200, still: true },
  far3: { x: 520, y: WATER_Y - 176 },
  far4: { x: 690, y: WATER_Y - 166 },
  mid1: { x: 130, y: WATER_Y - 92 },
  mid2: { x: 565, y: WATER_Y - 112 },
  nearLeft: { x: 78, y: WATER_Y - 150 },
  nearRight: { x: 648, y: WATER_Y - 140 },
} as const satisfies Readonly<Record<string, VoyageNode>>
const LINKS: readonly (readonly [from: VoyageNode, to: VoyageNode])[] = [
  [NODES.nearLeft, NODES.far1], [NODES.far1, NODES.far2], [NODES.far2, NODES.far3], [NODES.far3, NODES.far4],
  [NODES.far4, NODES.nearRight], [NODES.far1, NODES.mid1], [NODES.far3, NODES.mid2], [NODES.far2, NODES.mid2],
]

function ridgePoints(peaks: readonly VoyagePeak[], fromX = -20, toX = 740): string {
  const points: string[] = []
  for (let x = fromX; x <= toX; x += 3) {
    let height = 0
    for (const [peakX, peakHeight, halfWidth] of peaks) {
      // Hyperbolic distance rounds each summit instead of leaving a sharp cusp.
      const distance = Math.sqrt((Math.abs(x - peakX) / (halfWidth * 1.25)) ** 2 + 0.0064) - 0.08
      if (distance < 1) height = Math.max(height, peakHeight * (1 - distance) ** 1.7)
    }
    points.push(`${String(x)},${(WATER_Y - height).toFixed(1)}`)
  }
  return [...points, `${String(toX)},${String(WATER_Y)}`, `${String(fromX)},${String(WATER_Y)}`].join(' ')
}

function wavePath(y: number, amplitude: number): string {
  return `M-60 ${String(y)}${` q12 ${String(-amplitude)} 24 0 t24 0`.repeat(17)}`
}

function flashDelay(x: number): string {
  const fraction = (x - BOAT_FROM_X) / (BOAT_TO_X - BOAT_FROM_X)
  return `${((fraction - FLASH_LEAD) * CYCLE_S).toFixed(2)}s`
}

const SCENE_STYLE: VoyageStyle = {
  '--login-voyage-cycle': `${String(CYCLE_S)}s`,
  '--login-voyage-from': `${String(BOAT_FROM_X)}px`,
  '--login-voyage-to': `${String(BOAT_TO_X)}px`,
}

function VoyageNodeMark({ node }: { node: VoyageNode }) {
  return (
    <g>
      <circle className="login-voyage-node" cx={node.x} cy={node.y} r="3.6" />
      <circle
        className={node.still === true ? 'login-voyage-lit login-voyage-lit-still' : 'login-voyage-lit'}
        cx={node.x}
        cy={node.y}
        r="3.6"
        style={{ animationDelay: flashDelay(node.x) }}
      />
    </g>
  )
}

function VoyageBoat() {
  return (
    <g className="login-voyage-boat">
      <line className="login-voyage-wake" x1="-58" x2="-24" y1={WATER_Y + 2} y2={WATER_Y + 2} />
      <g transform={`translate(0 ${String(WATER_Y)})`}>
        <g className="login-voyage-bob">
          <LyteboatMarkIcon height={BOAT_SIZE} width={BOAT_SIZE} x={-16 * BOAT_SCALE} y={-25 * BOAT_SCALE} />
        </g>
      </g>
    </g>
  )
}

/** The scene, behind the login page's headline. */
export function StudioLoginVoyage() {
  return (
    <svg aria-hidden="true" className="login-voyage" preserveAspectRatio="xMidYMid meet" style={SCENE_STYLE} viewBox="0 80 720 290">
      <polygon className="login-voyage-ridge login-voyage-ridge-far" points={ridgePoints(FAR_PEAKS)} />
      {LINKS.map(([from, to]) => (
        <line className="login-voyage-link" key={`${String(from.x)}-${String(to.x)}`} x1={from.x} x2={to.x} y1={from.y} y2={to.y} />
      ))}
      <polygon className="login-voyage-ridge login-voyage-ridge-mid" points={ridgePoints(MID_PEAKS)} />
      <polygon className="login-voyage-ridge login-voyage-ridge-near" points={ridgePoints(NEAR_LEFT_PEAKS, -20, 200)} />
      <polygon className="login-voyage-ridge login-voyage-ridge-near" points={ridgePoints(NEAR_RIGHT_PEAKS, 520, 740)} />
      {Object.entries(NODES).map(([name, node]) => <VoyageNodeMark key={name} node={node} />)}
      <path className="login-voyage-wave login-voyage-wave-near" d={wavePath(308, 2.2)} />
      <path className="login-voyage-wave login-voyage-wave-mid" d={wavePath(324, 1.8)} />
      <path className="login-voyage-wave login-voyage-wave-far" d={wavePath(344, 1.4)} />
      <VoyageBoat />
    </svg>
  )
}
