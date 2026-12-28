/**
 * 用户心智's flow chart: a column of capability nodes per step, an edge as
 * wide as the sessions that took it, red where context was lost and in the
 * accent color where the score rose after the switch. A node is a link to
 * its capability's turns.
 * @module @lyteboat/studio-web/client/studio-insight-path-flow
 */

import { Link } from 'react-router-dom'
import { studioScoringTotalText } from './studio-flywheel-scoring.ts'
import { isStudioInsightStepScoreLow } from './studio-insight-format.ts'
import {
  STUDIO_INSIGHT_FLOW_COLUMN_PITCH, STUDIO_INSIGHT_FLOW_NODE_HEIGHT, STUDIO_INSIGHT_FLOW_NODE_WIDTH, STUDIO_INSIGHT_FLOW_ROW_PITCH, STUDIO_INSIGHT_FLOW_TOP,
  type StudioInsightFlowEdge, type StudioInsightFlowLayout, type StudioInsightFlowNode,
} from './studio-insight-path-flow-layout.ts'

const NODE_WIDTH = STUDIO_INSIGHT_FLOW_NODE_WIDTH
const NODE_HEIGHT = STUDIO_INSIGHT_FLOW_NODE_HEIGHT
const ROW_PITCH = STUDIO_INSIGHT_FLOW_ROW_PITCH
// As tall as the gap between two rows, so the label's backing covers the lines that cross it and touches no node.
const LOSS_LABEL_HEIGHT = ROW_PITCH - NODE_HEIGHT
const LOSS_LABEL_HALF_WIDTH = 48
const NAME_MAX_CHARS = 10
const EDGE_STROKES: Readonly<Record<StudioInsightFlowEdge['tone'], string>> = { loss: 'var(--err)', gain: 'var(--accent)', neutral: 'var(--line-strong)' }

/** The ends of an edge's curve and the x its two control points share. */
function flowEdgeCurve(edge: StudioInsightFlowEdge): { x1: number; y1: number; x2: number; y2: number; mx: number } {
  const x1 = edge.from.x + NODE_WIDTH
  const x2 = edge.to.x
  return { x1, y1: edge.from.y + NODE_HEIGHT / 2, x2, y2: edge.to.y + NODE_HEIGHT / 2, mx: (x1 + x2) / 2 }
}

/** Where an edge's 「丢失」 label goes: in the gap between two rows of nodes, at the point where the curve crosses that gap. */
function flowLossLabelSpot(edge: StudioInsightFlowEdge): { x: number; y: number } {
  const { x1, y1, x2, y2, mx } = flowEdgeCurve(edge)
  const gapOffset = NODE_HEIGHT + (ROW_PITCH - NODE_HEIGHT) / 2
  const row = Math.round(((y1 + y2) / 2 - STUDIO_INSIGHT_FLOW_TOP - gapOffset) / ROW_PITCH)
  const y = STUDIO_INSIGHT_FLOW_TOP + Math.max(0, row) * ROW_PITCH + gapOffset
  let nearest = { x: mx, miss: Infinity }
  for (let sample = 0; sample <= 50; sample += 1) {
    const t = sample / 50
    const u = 1 - t
    const curveX = u * u * u * x1 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * x2
    const curveY = u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2
    if (Math.abs(curveY - y) < nearest.miss) nearest = { x: curveX, miss: Math.abs(curveY - y) }
  }
  return { x: Math.min(Math.max(nearest.x, x1 + LOSS_LABEL_HALF_WIDTH), x2 - LOSS_LABEL_HALF_WIDTH), y }
}

function StudioInsightFlowNodeBox({ node, to }: { node: StudioInsightFlowNode; to: string }) {
  const low = isStudioInsightStepScoreLow(node.mean) || node.contextLossCount > 0
  const label = node.name.length > NAME_MAX_CHARS ? `${node.name.slice(0, NAME_MAX_CHARS - 1)}…` : node.name
  return (
    <Link aria-label={`${node.name} 对话明细`} className="flywheel-flow-node studio-flywheel-flow-link" to={to}>
      <title>{node.name}</title>
      <rect fill="var(--surface)" height={NODE_HEIGHT - 1} rx={4} stroke="var(--line-strong)" width={NODE_WIDTH - 1} x={node.x + 0.5} y={node.y + 0.5} />
      <text fill="var(--ink)" fontSize={13} x={node.x + 12} y={node.y + 19}>{label}</text>
      <text fill="var(--ink-subtle)" fontFamily="var(--mono)" fontSize={11} x={node.x + 12} y={node.y + 35}>
        <tspan fill={low ? 'var(--err)' : 'var(--ink-subtle)'}>{node.mean === null ? '—' : `${studioScoringTotalText(node.mean)} 分`}</tspan>
        {` · ${String(node.sessions)} 会话`}
      </text>
    </Link>
  )
}

/**
 * The chart of a layout that has at least two steps.
 * @param nodeHref - the path of 对话明细 with a node's turns.
 */
export function StudioInsightPathFlow({ layout, nodeHref }: { layout: StudioInsightFlowLayout; nodeHref(node: StudioInsightFlowNode): string }) {
  const maxSessions = Math.max(1, ...layout.edges.map(edge => edge.sessions))
  return (
    <svg aria-label="多轮流向" className="flywheel-flow" height={layout.height} role="img" viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`} width={layout.width}>
      {layout.edges.map((edge) => {
        const { x1, y1, x2, y2, mx } = flowEdgeCurve(edge)
        return (
          <g key={edge.key}>
            <path
              d={`M${String(x1)} ${String(y1)} C${String(mx)} ${String(y1)},${String(mx)} ${String(y2)},${String(x2)} ${String(y2)}`}
              fill="none"
              stroke={EDGE_STROKES[edge.tone]}
              strokeOpacity={edge.tone === 'neutral' ? 0.55 : 1}
              strokeWidth={2 + (4 * edge.sessions) / maxSessions}
            />
          </g>
        )
      })}
      {layout.edges.filter(edge => edge.tone === 'loss').map((edge) => {
        const spot = flowLossLabelSpot(edge)
        return (
          <g className="flywheel-flow-loss-label" key={`loss-${edge.key}`}>
            <rect height={LOSS_LABEL_HEIGHT} width={LOSS_LABEL_HALF_WIDTH * 2} x={spot.x - LOSS_LABEL_HALF_WIDTH} y={spot.y - LOSS_LABEL_HEIGHT / 2} />
            <text fill="var(--err)" fontFamily="var(--mono)" fontSize={11} textAnchor="middle" x={spot.x} y={spot.y + 4}>
              {edge.sessions} 会话 · 丢失 {edge.contextLossCount}
            </text>
          </g>
        )
      })}
      {Array.from({ length: layout.steps }, (_, column) => (
        <text fill="var(--ink-subtle)" fontFamily="var(--mono)" fontSize={11} key={`step-${String(column)}`} x={column * STUDIO_INSIGHT_FLOW_COLUMN_PITCH} y={14}>
          第 {column + 1} 步
        </text>
      ))}
      {layout.nodes.map(node => <StudioInsightFlowNodeBox key={node.key} node={node} to={nodeHref(node)} />)}
    </svg>
  )
}
