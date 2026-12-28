/**
 * The ontology page's left column: a tree of domains, kinds, and definitions,
 * under a search box.
 * @module @lyteboat/studio-web/client/studio-ontology-tree
 */

import { ChevronRightIcon, SearchIcon } from './studio-icons.tsx'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { StudioOntologyPageDomain, StudioOntologyPageNode } from '@lyteboat/contracts/studio'
import { STUDIO_ONTOLOGY_GUARD_RULE_HINT, StudioOntologyKindIcon } from './studio-ontology-kind-icon.tsx'
import { compareStudioOntologyKinds, studioOntologyKindLabel, studioOntologyBusinessDictionaryText } from './studio-ontology-vocabulary.ts'

interface StudioOntologyTreeProps {
  domains: StudioOntologyPageDomain[]
  nodes: StudioOntologyPageNode[]
  /** The domain being read. */
  domain: string
  selected: StudioOntologyPageNode | null
  onSelectDomain: (domain: string) => void
  onSelectNode: (nodeId: string) => void
}

interface StudioOntologyTreeKind {
  key: string
  kind: string
  nodes: StudioOntologyPageNode[]
}

function treeKinds(domain: string, nodes: StudioOntologyPageNode[]): StudioOntologyTreeKind[] {
  const groups = new Map<string, StudioOntologyPageNode[]>()
  for (const node of nodes) {
    if (node.domain !== domain) continue
    const group = groups.get(node.kind)
    if (group) group.push(node)
    else groups.set(node.kind, [node])
  }
  return [...groups]
    .sort(([a], [b]) => compareStudioOntologyKinds(a, b))
    .map(([kind, members]) => ({ key: `${domain}/${kind}`, kind, nodes: members }))
}

function matchesQuery(node: StudioOntologyPageNode, query: string): boolean {
  return [node.label, node.id, ...node.aliases].some(text => text.toLowerCase().includes(query))
}

function toggled(keys: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(keys)
  if (!next.delete(key)) next.add(key)
  return next
}

export const StudioOntologyTree = memo(function StudioOntologyTree({
  domains, nodes, domain, selected, onSelectDomain, onSelectNode,
}: StudioOntologyTreeProps) {
  const [query, setQuery] = useState('')
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set())
  /** A search expands everything; only the sections collapsed during it are kept. */
  const [foldedKeys, setFoldedKeys] = useState<ReadonlySet<string>>(new Set())
  const selectedRow = useRef<HTMLButtonElement | null>(null)
  const wanted = query.trim().toLowerCase()
  const shown = useMemo(() => wanted ? nodes.filter(node => matchesQuery(node, wanted)) : nodes, [nodes, wanted])

  // A definition selected on the graph is expanded to in the tree as well; it can still be collapsed afterwards.
  const [revealed, setRevealed] = useState('')
  const revealing = selected?.id ?? domain
  if (revealed !== revealing) {
    setRevealed(revealing)
    setOpenKeys(new Set([...openKeys, domain, ...(selected ? [selected.domain, `${selected.domain}/${selected.kind}`] : [])]))
  }
  useEffect(() => { selectedRow.current?.scrollIntoView({ block: 'nearest' }) }, [selected?.id])

  const isOpen = (key: string) => wanted ? !foldedKeys.has(key) : openKeys.has(key)
  const toggle = (key: string) => (wanted ? setFoldedKeys : setOpenKeys)(current => toggled(current, key))

  return (
    <nav aria-label="定义" className="ontology-tree">
      <div className="ontology-tree-search">
        <label className="radar-search">
          <SearchIcon />
          <input aria-label="搜名称、别名" onChange={event => { setQuery(event.target.value); setFoldedKeys(new Set()) }} placeholder="搜名称、别名" value={query} />
        </label>
      </div>
      <div className="ontology-tree-rows">
        {wanted && shown.length === 0 && <div className="ontology-tree-empty">没有匹配的定义</div>}
        {domains.map(entry => {
          const kinds = treeKinds(entry.name, shown)
          if (wanted && kinds.length === 0) return null
          const total = kinds.reduce((sum, group) => sum + group.nodes.length, 0)
          const current = !selected && entry.name === domain
          return (
            <div key={entry.name}>
              <div className={`ontology-row ontology-row-domain ${current ? 'selected' : ''}`}>
                <button
                  aria-expanded={isOpen(entry.name)}
                  aria-label={`${isOpen(entry.name) ? '收起' : '展开'}${entry.label}`}
                  className="ontology-row-toggle" onClick={() => toggle(entry.name)} type="button"
                >
                  <ChevronRightIcon />
                </button>
                <button
                  aria-current={current ? 'true' : undefined} className="ontology-row-main"
                  onClick={() => onSelectDomain(entry.name)} title={entry.description || undefined} type="button"
                >
                  <span className="ontology-row-name">{entry.label}</span>
                  <span className="ontology-count">{total}</span>
                </button>
              </div>
              {isOpen(entry.name) && (
                <div className="ontology-branch ontology-branch-domain">
                  {kinds.map(group => (
                    <div key={group.key}>
                      <button
                        aria-expanded={isOpen(group.key)} className="ontology-row ontology-row-kind"
                        onClick={() => toggle(group.key)} type="button"
                      >
                        <ChevronRightIcon />
                        <span className="ontology-row-name">{studioOntologyKindLabel(group.kind)}</span>
                        <span className="ontology-count">{group.nodes.length}</span>
                      </button>
                      {isOpen(group.key) && (
                        <div className="ontology-branch ontology-branch-kind">
                          {group.nodes.map(node => (
                            <button
                              aria-current={node.id === selected?.id ? 'true' : undefined}
                              className={`ontology-row ontology-row-node ${node.id === selected?.id ? 'selected' : ''}`}
                              key={node.id}
                              onClick={() => onSelectNode(node.id)}
                              ref={node.id === selected?.id ? selectedRow : undefined}
                              title={node.guard ? `${node.label}（${STUDIO_ONTOLOGY_GUARD_RULE_HINT}）` : node.label}
                              type="button"
                            >
                              <span className="ontology-row-name">{node.label}</span>
                              {node.guard && <StudioOntologyKindIcon guard kind={node.kind} />}
                              {node.businessDictionary && <span className="ontology-row-value">{studioOntologyBusinessDictionaryText(node.businessDictionary)}</span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </nav>
  )
})
