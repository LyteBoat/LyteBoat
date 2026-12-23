/**
 * An agent's tools: the list beside the chosen tool's description, when it
 * reaches the model, which skills require it, and its parameters.
 * `?tool=<name>` opens a tool; without it the first one is open.
 * @module @lyteboat/studio-web/client/studio-agent-tools
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { StudioTool } from '@lyteboat/contracts/studio'
import { studioApi } from './studio-api-client.ts'
import { useStudioCall } from './studio-call-state.ts'
import { StudioCodeBody } from './studio-code-body.tsx'
import { StudioCollapsedRail, StudioRailToggle, useStudioRailCollapse } from './studio-collapsible-rail.tsx'
import { StudioSearchBox } from './studio-search-box.tsx'
import { studioTextMatches } from './studio-text-filter.ts'
import { STUDIO_TOOL_REACH_COPY, studioToolParameters } from './studio-tool-copy.ts'

function StudioToolList({ tools, activeName, onSelect, onCollapse, query, onQuery }: {
  tools: readonly StudioTool[]
  activeName: string | undefined
  onSelect(name: string): void
  onCollapse(): void
  query: string
  onQuery(query: string): void
}) {
  const shown = useMemo(() => tools.filter(tool => studioTextMatches(query, [tool.name, tool.description, ...tool.requiredBy])), [query, tools])
  return (
    <div className="workspace-surface split-list">
      <div className="surface-heading">
        <span>工具</span>
        <span className="surface-heading-trail">
          <span>{tools.length}</span>
          <StudioRailToggle label="收起工具列表" onToggle={onCollapse} />
        </span>
      </div>
      <StudioSearchBox label="搜索工具" onChange={onQuery} placeholder="搜索工具" value={query} />
      <div className="document-list">
        {shown.map(tool => (
          <button className={`document-card document-button tool-list-card ${activeName === tool.name ? 'active' : ''}`} key={tool.name} onClick={() => onSelect(tool.name)} type="button">
            <div className="skill-list-card-top">
              <strong>{tool.name}</strong>
            </div>
            <p>{tool.description}</p>
          </button>
        ))}
        {tools.length === 0 && <div className="empty-surface">暂无工具</div>}
        {tools.length > 0 && shown.length === 0 && <div className="empty-surface">没有匹配的工具</div>}
      </div>
    </div>
  )
}

function StudioToolView({ tool }: { tool: StudioTool }) {
  const { count, text } = studioToolParameters(tool)
  const reach = STUDIO_TOOL_REACH_COPY[tool.reach]
  return (
    <div className="editor-sheet editor-sheet-fill">
      <div className="skill-detail-header">
        <div className="skill-detail-title-row">
          <div className="skill-detail-title-copy">
            <h2 className="skill-detail-name">{tool.name}</h2>
          </div>
        </div>
        <div className="skill-detail-chips">
          <span className="chip">{count} 个参数</span>
        </div>
      </div>

      {tool.description !== '' && <p className="detail-description">{tool.description}</p>}

      <table className="sys-kv-table studio-tool-visibility">
        <tbody>
          <tr><td>何时可见</td><td title={reach.explanation}>{reach.text}</td></tr>
          <tr><td>要求它的技能</td><td>{tool.requiredBy.length === 0 ? '没有' : tool.requiredBy.join('、')}</td></tr>
        </tbody>
      </table>

      <StudioCodeBody className="code-body-fill" value={text}>
        <pre className="code-light code-block-fill">{text === '' ? '// 未定义参数' : text}</pre>
      </StudioCodeBody>
    </div>
  )
}

/** The 工具 section of an agent's workspace. */
export function StudioAgentTools({ agentId }: { agentId: string }) {
  const { answer, error } = useStudioCall(useCallback(() => studioApi.tools(agentId), [agentId]))
  const [searchParams] = useSearchParams()
  const requested = searchParams.get('tool')
  const [chosen, setChosen] = useState(requested)
  const [query, setQuery] = useState('')
  const [collapsed, toggleCollapsed] = useStudioRailCollapse('agent-tools')

  useEffect(() => {
    if (requested !== null) setChosen(requested)
  }, [requested])

  if (error !== null) return <div className="empty-surface">{error}</div>
  if (answer === null) return <div className="empty-surface">载入中…</div>
  const { tools } = answer
  const selected = tools.find(tool => tool.name === chosen) ?? tools[0]

  return (
    <section className={`workspace-split ${collapsed ? 'list-collapsed' : ''}`}>
      {collapsed
        ? <StudioCollapsedRail count={tools.length} label="工具" onExpand={toggleCollapsed} />
        : <StudioToolList activeName={selected?.name} onCollapse={toggleCollapsed} onQuery={setQuery} onSelect={setChosen} query={query} tools={tools} />}
      <div className="workspace-surface split-detail">
        {selected === undefined ? <div className="empty-surface">未选择工具</div> : <StudioToolView tool={selected} />}
      </div>
    </section>
  )
}
