/**
 * One box of the graph, and its size. The size is computed from the text's
 * length, without waiting for the browser to lay it out, so a new graph is
 * placed in one pass.
 * @module @lyteboat/studio-web/client/studio-ontology-graph-node-box
 */

import type { Node, NodeProps } from '@xyflow/react'
import { memo } from 'react'
import type { StudioOntologyBoxSize } from './studio-ontology-graph-layout.ts'
import type { StudioOntologyGraphItem } from './studio-ontology-graph-scope.ts'
import { StudioOntologyKindChip } from './studio-ontology-kind-icon.tsx'
import { studioOntologyKindLabel, studioOntologyNodeTrail } from './studio-ontology-vocabulary.ts'

export type StudioOntologyFlowNode = Node<{ item: StudioOntologyGraphItem; foreign: boolean }, 'studioOntologyBox'>

const MAX_BOX_WIDTH = 260

function textEms(text: string): number {
  let ems = 0
  for (const char of text) ems += (char.codePointAt(0) ?? 0) > 255 ? 1 : 0.62
  return ems
}

function boxText(item: StudioOntologyGraphItem, foreign: boolean): { name: string; kind: string; trail: string } {
  if (item.type === 'pile') {
    return { name: `${studioOntologyKindLabel(item.kind)} ${item.count}`, kind: item.open ? '收起' : '展开', trail: '' }
  }
  return { name: item.node.label, kind: studioOntologyKindLabel(item.node.kind), trail: studioOntologyNodeTrail(item.node, foreign) }
}

export function studioOntologyBoxSize(item: StudioOntologyGraphItem, foreign: boolean): StudioOntologyBoxSize {
  const { name, kind, trail } = boxText(item, foreign)
  const isObject = item.type === 'definition' && item.node.kind === 'object'
  const subWidth = textEms(kind) * 11 + (trail ? 8 + textEms(trail) * 11 : 0)
  const textWidth = Math.max(textEms(name) * (isObject ? 14 : 13), subWidth)
  const width = Math.ceil((textWidth + (isObject ? 60 : 54)) / 4) * 4
  return { width: Math.min(width, MAX_BOX_WIDTH), height: isObject ? 52 : 44 }
}

export const StudioOntologyGraphNodeBox = memo(function StudioOntologyGraphNodeBox({ data }: NodeProps<StudioOntologyFlowNode>) {
  const { item, foreign } = data
  const { name, kind, trail } = boxText(item, foreign)
  const nodeKind = item.type === 'pile' ? item.kind : item.node.kind
  const classes = [
    'ontology-box',
    item.type === 'definition' && nodeKind === 'object' ? 'ontology-box-object' : '',
    foreign ? 'ontology-box-foreign' : '',
  ].filter(Boolean).join(' ')
  return (
    <button
      aria-expanded={item.type === 'pile' ? item.open : undefined}
      className={classes}
      data-ontology-item={item.id}
      title={name}
      type="button"
    >
      <StudioOntologyKindChip guard={item.type === 'definition' && item.node.guard} kind={nodeKind} />
      <span className="ontology-box-text">
        <span className="ontology-box-name">{name}</span>
        <span className="ontology-box-sub">
          <span>{kind}</span>
          {trail && <span className={foreign ? '' : 'ontology-box-value'}>{trail}</span>}
        </span>
      </span>
    </button>
  )
})
