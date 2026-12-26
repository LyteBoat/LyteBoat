/**
 * The ontology page's right column: what the selected definition declares,
 * what it uses, and what uses it.
 * @module @lyteboat/studio-web/client/studio-ontology-detail-panel
 */

import { ChevronRightIcon } from './studio-icons.tsx'
import { Fragment, type ReactNode } from 'react'
import type { StudioOntologyPageEdge, StudioOntologyPageNode, StudioOntologyBusinessDictionaryValue } from '@lyteboat/contracts/studio'
import type { StudioOntologyIndex } from './studio-ontology-graph-scope.ts'
import { StudioOntologyKindName } from './studio-ontology-kind-icon.tsx'
import { STUDIO_ONTOLOGY_EDGE_ORDER, studioOntologyEdgeLabel, studioOntologyFieldTypeLabel, studioOntologyNodeTrail, studioOntologyBusinessDictionaryText } from './studio-ontology-vocabulary.ts'

interface StudioOntologyDetailPanelProps {
  index: StudioOntologyIndex
  node: StudioOntologyPageNode
  onSelect: (nodeId: string) => void
}

export function StudioOntologyDetailPanel({ index, node, onSelect }: StudioOntologyDetailPanelProps) {
  const outgoing = index.outgoing.get(node.id) ?? []
  const incoming = index.incoming.get(node.id) ?? []
  const edgeKinds = [...new Set([...STUDIO_ONTOLOGY_EDGE_ORDER, ...outgoing.map(edge => edge.kind)])]
  return (
    <aside aria-label="定义详情" className="ontology-detail">
      <div className="ontology-detail-head">
        <h2>{node.label}</h2>
        <StudioOntologyKindName className="ontology-sub" node={node} />
      </div>
      <div className="ontology-mono ontology-sub">{node.id}</div>
      <dl className="ontology-facts">
        {node.businessDictionary && <StudioOntologyBusinessDictionaryFacts businessDictionary={node.businessDictionary} />}
        {node.confirm !== null && <StudioOntologyFact name="执行前确认">{node.confirm ? '要' : '不要'}</StudioOntologyFact>}
        {node.internal && <StudioOntologyFact name="内部">模型查不到这条定义</StudioOntologyFact>}
        {node.description && <StudioOntologyFact name="说明">{node.description}</StudioOntologyFact>}
        {node.aliases.length > 0 && <StudioOntologyFact name="别名">{node.aliases.join('、')}</StudioOntologyFact>}
        {node.location && <StudioOntologyFact name="定义位置"><StudioOntologyLocation location={node.location} /></StudioOntologyFact>}
      </dl>

      {node.fields.length > 0 && (
        <StudioOntologyDetailSection count={node.fields.length} title={node.kind === 'object' ? '属性' : '要填的'}>
          {node.fields.map(field => (
            <div className="ontology-detail-row" key={field.name}>
              <span className="ontology-detail-name">
                {field.description && <>{field.description} </>}
                <span className={`ontology-mono ${field.description ? 'ontology-sub' : ''}`}>{field.name}</span>
              </span>
              <span className="ontology-detail-tail" title={field.choices.join('、') || undefined}>
                {field.choices.join('、') || studioOntologyFieldTypeLabel(field.type)}{field.many ? '，可多个' : ''}{field.required ? '' : '，可不填'}
              </span>
            </div>
          ))}
        </StudioOntologyDetailSection>
      )}
      {edgeKinds.map(kind => {
        const edges = outgoing.filter(edge => edge.kind === kind)
        if (edges.length === 0) return null
        return (
          <StudioOntologyDetailSection count={edges.length} key={kind} title={studioOntologyEdgeLabel(kind)}>
            {edges.map(edge => (
              <StudioOntologyRelationRow
                key={`${edge.target}|${edge.link}`} onSelect={onSelect} other={index.nodes.get(edge.target)}
                tail={other => [edgeLinkText(edge), studioOntologyNodeTrail(other, other.domain !== node.domain)]}
              />
            ))}
          </StudioOntologyDetailSection>
        )
      })}
      {incoming.length > 0 && (
        <StudioOntologyDetailSection count={incoming.length} title="用到它的">
          {incoming.map(edge => (
            <StudioOntologyRelationRow
              key={`${edge.source}|${edge.kind}|${edge.link}`} onSelect={onSelect} other={index.nodes.get(edge.source)}
              tail={other => [studioOntologyEdgeLabel(edge.kind), other.domain === node.domain ? '' : `${other.domainLabel}领域`]}
            />
          ))}
        </StudioOntologyDetailSection>
      )}
      {node.tests.length > 0 && (
        <StudioOntologyDetailSection count={node.tests.length} title="用例">
          {node.tests.map(test => (
            <div className="ontology-detail-row" key={test.location + test.name} title={test.location}>
              <span className="ontology-detail-name">{test.description || test.name}</span>
            </div>
          ))}
        </StudioOntologyDetailSection>
      )}
    </aside>
  )
}

/** Breaks only after a slash when the place does not fit, never inside a file name. */
function StudioOntologyLocation({ location }: { location: string }) {
  return (
    <span className="ontology-mono ontology-dim">
      {location.split(/(?<=\/)/).map((part, index) => <Fragment key={index}>{part}<wbr /></Fragment>)}
    </span>
  )
}

function edgeLinkText(edge: StudioOntologyPageEdge): string {
  if (!edge.link) return ''
  return edge.many ? `${edge.link}，多个` : edge.link
}

function StudioOntologyFact({ name, children }: { name: string; children: ReactNode }) {
  return <Fragment><dt>{name}</dt><dd>{children}</dd></Fragment>
}

function StudioOntologyBusinessDictionaryFacts({ businessDictionary }: { businessDictionary: StudioOntologyBusinessDictionaryValue }) {
  const unit = businessDictionary.unit ? ` ${businessDictionary.unit}` : ''
  return (
    <>
      <StudioOntologyFact name="取值">
        {businessDictionary.scalar
          ? <span className="ontology-mono">{studioOntologyBusinessDictionaryText(businessDictionary)}</span>
          : <pre className="ontology-structure">{businessDictionary.text}</pre>}
      </StudioOntologyFact>
      {businessDictionary.bounds && (
        <StudioOntologyFact name="范围"><span className="ontology-mono">{businessDictionary.bounds[0]} – {businessDictionary.bounds[1]}{unit}</span></StudioOntologyFact>
      )}
    </>
  )
}

export function StudioOntologyDetailSection({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="ontology-detail-section">
      <h3>{title}<span className="ontology-count">{count}</span></h3>
      {children}
    </section>
  )
}

interface StudioOntologyRelationRowProps {
  other: StudioOntologyPageNode | undefined
  /** The small text at the row's end; empty parts are left out. */
  tail: (other: StudioOntologyPageNode) => string[]
  onSelect: (nodeId: string) => void
}

function StudioOntologyRelationRow({ other, tail, onSelect }: StudioOntologyRelationRowProps) {
  if (!other) return null
  return (
    <button className="ontology-detail-row" onClick={() => onSelect(other.id)} type="button">
      <StudioOntologyKindName className="ontology-detail-kind" node={other} />
      <span className="ontology-detail-name" title={other.label}>{other.label}</span>
      <span className="ontology-detail-tail">{tail(other).filter(Boolean).join('，')}</span>
      <ChevronRightIcon />
    </button>
  )
}
