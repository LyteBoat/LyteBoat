/**
 * The skills page's left list: how the agent picks its skills, the search, and
 * a card per skill.
 * @module @lyteboat/studio-web/client/studio-skill-list
 */

import { useMemo } from 'react'
import type { StudioSkillRouting, StudioSkillSummary } from '@lyteboat/contracts/studio'
import { StudioRailToggle } from './studio-collapsible-rail.tsx'
import { StudioSearchBox } from './studio-search-box.tsx'
import { studioSkillPolicy, studioSkillRoutingText } from './studio-skill-copy.ts'
import { studioTextMatches } from './studio-text-filter.ts'

/** `activeName` is the skill marked as open; null while it is being edited. */
export function StudioSkillList({ skills, routing, activeName, onSelect, onCollapse, query, onQuery }: {
  skills: readonly StudioSkillSummary[]
  routing: StudioSkillRouting
  activeName: string | null
  onSelect(name: string): void
  onCollapse(): void
  query: string
  onQuery(query: string): void
}) {
  const shown = useMemo(
    () => skills.filter(skill => studioTextMatches(query, [skill.name, skill.description, skill.path ?? '', ...skill.requiredTools])),
    [query, skills],
  )
  const routingText = studioSkillRoutingText(routing)
  return (
    <div className="workspace-surface split-list">
      <div className="surface-heading">
        <span>技能</span>
        <span className="surface-heading-trail">
          <span>{skills.length}</span>
          <StudioRailToggle label="收起技能列表" onToggle={onCollapse} />
        </span>
      </div>
      <p className="studio-skill-routing" title={routingText}>{routingText}</p>
      <StudioSearchBox label="搜索技能" onChange={onQuery} placeholder="搜索技能" value={query} />
      <div className="document-list">
        {shown.map(skill => (
          <button className={`document-card document-button skill-list-card ${activeName === skill.name ? 'active' : ''}`} key={skill.name} onClick={() => onSelect(skill.name)} type="button">
            <div className="skill-list-card-top">
              <strong>{skill.name}</strong>
              <span className="skill-list-card-badges">
                {skill.metadataProblem !== undefined && <span className="badge warn">解析失败</span>}
                <span className="skill-policy-chip">{studioSkillPolicy(skill)}</span>
              </span>
            </div>
            <p>{skill.description === '' ? skill.path : skill.description}</p>
          </button>
        ))}
        {skills.length === 0 && <div className="empty-surface">暂无技能</div>}
        {skills.length > 0 && shown.length === 0 && <div className="empty-surface">没有匹配的技能</div>}
      </div>
    </div>
  )
}
