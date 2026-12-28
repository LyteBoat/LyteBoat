/**
 * The icons of the definition kinds, the icon chip a graph node carries, and a
 * kind's name with its lock.
 * @module @lyteboat/studio-web/client/studio-ontology-kind-icon
 */

import type { ReactNode } from 'react'
import type { StudioOntologyPageNode } from '@lyteboat/contracts/studio'
import { studioOntologyKindFamily, studioOntologyKindLabel } from './studio-ontology-vocabulary.ts'

const STUDIO_ONTOLOGY_KIND_SHAPES: Record<string, ReactNode> = {
  object: <><path d="M8 2 13.5 5v6L8 14 2.5 11V5z" /><path d="M2.5 5 8 8l5.5-3M8 8v6" /></>,
  business_dictionary: (
    <>
      <path d="M2.5 5h11M2.5 11h11" />
      <circle cx="6" cy="5" fill="currentColor" r="1.7" />
      <circle cx="10.5" cy="11" fill="currentColor" r="1.7" />
    </>
  ),
  calculation: <path d="M11.5 3.5h-7L8.5 8l-4 4.5h7" />,
  rule: <><circle cx="8" cy="8" r="5.5" /><path d="m5.6 8.2 1.7 1.7 3.2-3.6" /></>,
  guard_rule: <><rect height="6.5" rx="1.5" width="9" x="3.5" y="7" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></>,
  action: <path d="M9 1.8 3.8 9h3.7L7 14.2 12.2 7H8.5z" />,
  provider: (
    <>
      <ellipse cx="8" cy="4.2" rx="4.8" ry="2" />
      <path d="M3.2 4.2v7.6c0 1.1 2.1 2 4.8 2s4.8-.9 4.8-2V4.2M3.2 8c0 1.1 2.1 2 4.8 2s4.8-.9 4.8-2" />
    </>
  ),
  gateway: <path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />,
}

const UNKNOWN_KIND_SHAPE = <rect height="9" rx="2" width="9" x="3.5" y="3.5" />

export function StudioOntologyKindIcon({ kind, guard = false }: { kind: string; guard?: boolean }) {
  return (
    <svg
      aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round"
      strokeLinejoin="round" strokeWidth="1.4" viewBox="0 0 16 16"
    >
      {STUDIO_ONTOLOGY_KIND_SHAPES[guard ? 'guard_rule' : kind] ?? UNKNOWN_KIND_SHAPE}
    </svg>
  )
}

export function StudioOntologyKindChip({ kind, guard = false }: { kind: string; guard?: boolean }) {
  return (
    <span className={`ontology-chip ontology-family-${studioOntologyKindFamily(kind)}`}>
      <StudioOntologyKindIcon guard={guard} kind={kind} />
    </span>
  )
}

/** The lock's tooltip: the page has no kind of its own for a guard rule, so hovering explains it. */
export const STUDIO_ONTOLOGY_GUARD_RULE_HINT = '访问规则'

interface StudioOntologyKindNameProps {
  node: Pick<StudioOntologyPageNode, 'kind' | 'guard'>
  className: string
}

/** A kind's name. A guard rule has a lock after the name, the only thing that tells it from a plain rule on the page. */
export function StudioOntologyKindName({ node, className }: StudioOntologyKindNameProps) {
  return (
    <span className={`${className} ontology-kind-name`} title={node.guard ? STUDIO_ONTOLOGY_GUARD_RULE_HINT : undefined}>
      {studioOntologyKindLabel(node.kind)}
      {node.guard && <StudioOntologyKindIcon guard kind={node.kind} />}
    </span>
  )
}
