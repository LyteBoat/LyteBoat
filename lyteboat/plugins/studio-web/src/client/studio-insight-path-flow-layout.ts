/**
 * Where 用户心智's flow chart puts everything: one column of capability nodes
 * per step of the most common paths, each column's nodes from the most
 * sessions down, and an edge wherever sessions went from a node to one of the
 * next column, toned by whether context was lost there or the score rose.
 * @module @lyteboat/studio-web/client/studio-insight-path-flow-layout
 */

import type { FlywheelInsightPath, FlywheelInsightTransition } from '@lyteboat/contracts/flywheel'
import { hasStudioFlywheelScoreGained } from './studio-flywheel-scoring.ts'

const MAX_STEPS = 4
const MAX_NODES_PER_COLUMN = 6
/** A node's box. */
export const STUDIO_INSIGHT_FLOW_NODE_WIDTH = 160
export const STUDIO_INSIGHT_FLOW_NODE_HEIGHT = 44
/** From one row's top to the next. */
export const STUDIO_INSIGHT_FLOW_ROW_PITCH = 56
/** From one column's left edge to the next. */
export const STUDIO_INSIGHT_FLOW_COLUMN_PITCH = STUDIO_INSIGHT_FLOW_NODE_WIDTH + 114
/** The first row's top; the step labels sit above it. */
export const STUDIO_INSIGHT_FLOW_TOP = 28

/** One capability at one step. */
export interface StudioInsightFlowNode {
  key: string
  capabilityId: string
  name: string
  sessions: number
  /** The mean of the scored turns at this step; null when none was scored. */
  mean: number | null
  contextLossCount: number
  x: number
  y: number
}

/** The sessions that went from one node to a node of the next column. */
export interface StudioInsightFlowEdge {
  key: string
  from: StudioInsightFlowNode
  to: StudioInsightFlowNode
  sessions: number
  contextLossCount: number
  tone: 'neutral' | 'loss' | 'gain'
}

/** The chart; `steps` is 0, and the rest empty, when no path has two steps. */
export interface StudioInsightFlowLayout {
  width: number
  height: number
  steps: number
  nodes: StudioInsightFlowNode[]
  /** The neutral edges first, so that a toned one is drawn over them. */
  edges: StudioInsightFlowEdge[]
}

interface FlowNodeTally {
  key: string
  capabilityId: string
  name: string
  sessions: number
  scoreSum: number
  scoredCount: number
  contextLossCount: number
}

interface FlowEdgeTally {
  fromKey: string
  toKey: string
  pair: string
  sessions: number
  contextLossCount: number
}

function flowNodeKey(column: number, capabilityId: string): string {
  return `${String(column)}:${capabilityId}`
}

/** Every node and edge the paths' first `steps` steps go through, with the sessions and scores of the paths that share them added up. */
function tallyFlow(paths: readonly FlywheelInsightPath[], steps: number): { columns: Map<string, FlowNodeTally>[]; edges: Map<string, FlowEdgeTally> } {
  const columns = Array.from({ length: steps }, () => new Map<string, FlowNodeTally>())
  const edges = new Map<string, FlowEdgeTally>()
  for (const path of paths) {
    const sessions = Math.max(0, path.sessionCount)
    let previous: { key: string; capabilityId: string } | null = null
    for (const [column, node] of path.nodes.slice(0, steps).entries()) {
      const key = flowNodeKey(column, node.capabilityId)
      const tally = columns[column]?.get(key) ?? { key, capabilityId: node.capabilityId, name: node.name, sessions: 0, scoreSum: 0, scoredCount: 0, contextLossCount: 0 }
      tally.sessions += sessions
      tally.scoreSum += node.mean === null ? 0 : node.mean * node.scoredCount
      tally.scoredCount += node.scoredCount
      tally.contextLossCount += node.contextLossCount
      columns[column]?.set(key, tally)
      if (previous !== null) {
        const edgeKey = `${previous.key}->${key}`
        const edge = edges.get(edgeKey) ?? { fromKey: previous.key, toKey: key, pair: `${previous.capabilityId}->${node.capabilityId}`, sessions: 0, contextLossCount: 0 }
        edge.sessions += sessions
        edge.contextLossCount += node.contextLossCount
        edges.set(edgeKey, edge)
      }
      previous = { key, capabilityId: node.capabilityId }
    }
  }
  return { columns, edges }
}

/**
 * @param paths - the most common paths.
 * @param transitions - the span's transitions between capabilities, which say where the score rose after a switch.
 * @returns the chart of the paths' first four steps, six nodes a column at most; an edge to or from a node left out is left out too.
 */
export function studioInsightFlowLayout(paths: readonly FlywheelInsightPath[], transitions: readonly FlywheelInsightTransition[]): StudioInsightFlowLayout {
  const steps = Math.min(MAX_STEPS, Math.max(0, ...paths.map(path => path.nodes.length)))
  if (steps < 2) return { width: 0, height: 0, steps: 0, nodes: [], edges: [] }
  const tallies = tallyFlow(paths, steps)

  const nodes = new Map<string, StudioInsightFlowNode>()
  let rows = 0
  for (const [column, tally] of tallies.columns.entries()) {
    const shown = [...tally.values()].toSorted((a, b) => b.sessions - a.sessions || b.scoredCount - a.scoredCount).slice(0, MAX_NODES_PER_COLUMN)
    rows = Math.max(rows, shown.length)
    for (const [row, node] of shown.entries()) {
      nodes.set(node.key, {
        key: node.key,
        capabilityId: node.capabilityId,
        name: node.name,
        sessions: node.sessions,
        mean: node.scoredCount > 0 ? node.scoreSum / node.scoredCount : null,
        contextLossCount: node.contextLossCount,
        x: column * STUDIO_INSIGHT_FLOW_COLUMN_PITCH,
        y: STUDIO_INSIGHT_FLOW_TOP + row * STUDIO_INSIGHT_FLOW_ROW_PITCH,
      })
    }
  }

  const deltaByPair = new Map(transitions.map(transition => [`${transition.fromCapabilityId}->${transition.toCapabilityId}`, transition.baselineDelta]))
  const edges: StudioInsightFlowEdge[] = []
  for (const [key, edge] of tallies.edges) {
    const from = nodes.get(edge.fromKey)
    const to = nodes.get(edge.toKey)
    if (from === undefined || to === undefined) continue
    const gained = hasStudioFlywheelScoreGained(deltaByPair.get(edge.pair))
    edges.push({ key, from, to, sessions: edge.sessions, contextLossCount: edge.contextLossCount, tone: edge.contextLossCount > 0 ? 'loss' : gained ? 'gain' : 'neutral' })
  }

  return {
    width: (steps - 1) * STUDIO_INSIGHT_FLOW_COLUMN_PITCH + STUDIO_INSIGHT_FLOW_NODE_WIDTH,
    height: STUDIO_INSIGHT_FLOW_TOP + (rows - 1) * STUDIO_INSIGHT_FLOW_ROW_PITCH + STUDIO_INSIGHT_FLOW_NODE_HEIGHT + 8,
    steps,
    nodes: [...nodes.values()],
    edges: edges.toSorted((a, b) => Number(a.tone !== 'neutral') - Number(b.tone !== 'neutral')),
  }
}
