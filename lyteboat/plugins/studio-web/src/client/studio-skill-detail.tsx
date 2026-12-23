/**
 * One skill on the skills page: its facts and SKILL.md beside its diagnostics,
 * or the editor that replaces the whole SKILL.md. The header and the facts come
 * from the list, so they show while the file is read.
 * @module @lyteboat/studio-web/client/studio-skill-detail
 */

import type { StudioSkillDetail, StudioSkillSummary } from '@lyteboat/contracts/studio'
import { StudioCodeBody } from './studio-code-body.tsx'
import { studioSkillInvokers, studioSkillPolicy, studioSkillUpdatedText } from './studio-skill-copy.ts'
import { StudioSkillDiagnosticsPanel, type StudioSkillDiagnosticsRun } from './studio-skill-diagnostics.tsx'

/** The tabs of a skill's detail. */
export type StudioSkillDetailTab = 'skill' | 'diagnostics'

function StudioSkillFacts({ skill }: { skill: StudioSkillSummary }) {
  return (
    <div className="studio-skill-facts">
      <table className="sys-kv-table"><tbody>
        <tr><td>谁能调用</td><td>{studioSkillInvokers(skill)}</td></tr>
        <tr><td>要求的工具</td><td>{skill.requiredTools.length === 0 ? '没有' : skill.requiredTools.join('、')}</td></tr>
        {skill.updatedAt !== undefined && <tr><td>更新时间</td><td>{studioSkillUpdatedText(skill.updatedAt)}</td></tr>}
        {skill.metadataProblem !== undefined && <tr className="studio-skill-metadata-problem"><td>元数据无效</td><td>{skill.metadataProblem}</td></tr>}
      </tbody></table>
    </div>
  )
}

function StudioSkillFile({ detail, error }: { detail: StudioSkillDetail | null; error: string | null }) {
  if (error !== null) return <div className="empty-surface">载入失败：{error}</div>
  if (detail === null) return <div className="empty-surface">载入中…</div>
  const text = detail.file ?? detail.content
  return (
    <StudioCodeBody className="code-body-fill" value={text}>
      <pre className="code-block code-block-fill">{text === '' ? '文件为空' : text}</pre>
    </StudioCodeBody>
  )
}

/**
 * @param skill - the skill as the list has it.
 * @param detail - its file, or null until read; `error` says why it could not be.
 * @param onEdit - opens the editor; null for whoever may not edit, and for a skill without a file.
 */
export function StudioSkillView({ skill, detail, error, tab, onTab, onEdit, diagnostics }: {
  skill: StudioSkillSummary
  detail: StudioSkillDetail | null
  error: string | null
  tab: StudioSkillDetailTab
  onTab(tab: StudioSkillDetailTab): void
  onEdit: (() => void) | null
  diagnostics: StudioSkillDiagnosticsRun
}) {
  const policy = studioSkillPolicy(skill)
  return (
    <div className={`editor-sheet ${tab === 'skill' ? 'editor-sheet-fill' : ''}`}>
      <div className="skill-detail-header">
        <div className="skill-detail-title-row">
          <div className="skill-detail-title-copy">
            <h2 className="skill-detail-name">{skill.name}</h2>
            {skill.path !== undefined && <code className="skill-detail-path">{skill.path}</code>}
          </div>
          {onEdit !== null && (
            <div className="button-row">
              <button className="action-button" onClick={onEdit} type="button">编辑</button>
            </div>
          )}
        </div>
        <div className="skill-detail-chips">
          {skill.path !== undefined && <span className="badge">本地</span>}
          {skill.metadataProblem !== undefined && <span className="badge warn">解析失败</span>}
          <span className={`badge ${policy === 'auto' ? 'accent' : ''}`}>{policy}</span>
        </div>
      </div>

      <div className="skill-detail-tabs">
        <button className={tab === 'skill' ? 'active' : ''} onClick={() => onTab('skill')} type="button">SKILL.md</button>
        <button className={tab === 'diagnostics' ? 'active' : ''} onClick={() => onTab('diagnostics')} type="button">诊断</button>
      </div>

      {tab === 'skill' && <StudioSkillFacts skill={skill} />}
      {tab === 'skill' && <StudioSkillFile detail={detail} error={error} />}
      {tab === 'diagnostics' && <StudioSkillDiagnosticsPanel {...diagnostics} />}
    </div>
  )
}

/** The editor of a whole SKILL.md, frontmatter included. */
export function StudioSkillEditor({ draft, saving, onDraft, onSave, onCancel }: {
  draft: string
  saving: boolean
  onDraft(draft: string): void
  onSave(): void
  onCancel(): void
}) {
  return (
    <div className="editor-sheet">
      <div className="surface-heading">
        <span>编辑技能</span>
      </div>
      <label className="form-field form-field-fill">
        <span>SKILL.md 内容</span>
        <textarea onChange={event => onDraft(event.target.value)} spellCheck={false} value={draft} />
      </label>
      <div className="button-row">
        <button className="action-button" disabled={saving} onClick={onCancel} type="button">取消</button>
        <button className="action-button action-button-primary" disabled={saving || draft.trim() === ''} onClick={onSave} type="button">保存</button>
      </div>
    </div>
  )
}
