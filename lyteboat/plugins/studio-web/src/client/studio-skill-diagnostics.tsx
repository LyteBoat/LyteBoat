/**
 * A skill's diagnostics: a button before the first run; after one, every rule
 * passed or failed, and the failed ones as a table whose rows open onto their
 * evidence and fix hint. Only the deterministic rules run; nothing here asks a
 * model.
 * @module @lyteboat/studio-web/client/studio-skill-diagnostics
 */

import { useState } from 'react'
import type { StudioSkillDiagnosticsAnswer } from '@lyteboat/contracts/studio'
import { ChevronRightIcon } from './studio-icons.tsx'
import { formatStudioRelativeTime } from './studio-relative-time.ts'
import { studioWordedSkillFindings, type StudioWordedSkillFinding } from './studio-skill-finding-copy.ts'
import { toggledStudioSet } from './studio-toggled-set.ts'

const FINDING_LEVELS: Readonly<Record<StudioWordedSkillFinding['level'], { label: string; tone: string; icon: string }>> = {
  error: { label: '错误', tone: 'error', icon: '!' },
  warn: { label: '警告', tone: 'warning', icon: '△' },
}

/** The last report, null before the first; whether a run is under way; and what starts one. */
export interface StudioSkillDiagnosticsRun {
  report: StudioSkillDiagnosticsAnswer | null
  running: boolean
  onDiagnose(): void
}

function StudioConflictRow({ finding, expanded, onToggle }: { finding: StudioWordedSkillFinding; expanded: boolean; onToggle(): void }) {
  const level = FINDING_LEVELS[finding.level]
  return (
    <>
      <tr
        aria-expanded={expanded}
        className={`skill-diagnostics-conflict-row ${expanded ? 'expanded' : ''}`}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onToggle()
        }}
        role="button"
        tabIndex={0}
      >
        <td><ChevronRightIcon aria-hidden="true" className="skill-diagnostics-conflict-chevron" /></td>
        <td><span className="skill-diagnostics-judge rule">RULE</span></td>
        <td><span aria-label={level.label} className={`skill-diagnostics-level-icon ${level.tone}`} title={level.label}>{level.icon}</span></td>
        <td>{finding.label}</td>
        <td>{finding.message}</td>
      </tr>
      {expanded && (
        <tr className="skill-diagnostics-conflict-detail-row">
          <td colSpan={5}>
            <div className="skill-diagnostics-conflict-detail">
              <div className="skill-diagnostics-conflict-evidence">
                <span className="skill-diagnostics-section-title">证据</span>
                <code>{finding.evidence ?? '-'}</code>
              </div>
              <div className="skill-diagnostics-conflict-fix">
                <span className="skill-diagnostics-section-title">修改提示</span>
                <code>{finding.suggestion ?? '-'}</code>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

function StudioConflictsSection({ failed }: { failed: StudioWordedSkillFinding[] }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  if (failed.length === 0) {
    return (
      <div className="skill-diagnostics-section">
        <div className="skill-diagnostics-section-head">
          <span className="skill-diagnostics-section-title">冲突</span>
        </div>
        <div className="skill-diagnostics-compact-empty">
          <span aria-hidden="true" className="skill-diagnostics-status ok">✓</span>
          <span>无冲突</span>
        </div>
      </div>
    )
  }
  return (
    <div className="skill-diagnostics-section">
      <div className="skill-diagnostics-section-head">
        <span className="skill-diagnostics-section-title">冲突</span>
        <span className="skill-diagnostics-meta">共 {failed.length} 项</span>
      </div>
      <div className="skill-diagnostics-table-wrap">
        <table className="skill-diagnostics-table">
          <thead>
            <tr>
              <th aria-label="展开"></th>
              <th>判定</th>
              <th>级别</th>
              <th>类型</th>
              <th>冲突</th>
            </tr>
          </thead>
          <tbody>
            {failed.map(finding => (
              <StudioConflictRow expanded={expanded.has(finding.rule)} finding={finding} key={finding.rule} onToggle={() => setExpanded(current => toggledStudioSet(current, finding.rule))} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function StudioDiagnosticsReport({ report, running, onDiagnose }: StudioSkillDiagnosticsRun & { report: StudioSkillDiagnosticsAnswer }) {
  const findings = studioWordedSkillFindings(report)
  const failed = findings.filter(finding => !finding.passed)
  return (
    <div className="skill-diagnostics-panel">
      <div className="skill-diagnostics-head">
        <div>
          <span className="skill-diagnostics-title">诊断</span>
          <span className="skill-diagnostics-sub">规则检查 · {formatStudioRelativeTime(report.generatedAt)}</span>
        </div>
        <div className="skill-diagnostics-actions">
          <button className="action-button skill-diagnostics-action" disabled={running} onClick={onDiagnose} type="button">
            {running ? '诊断中…' : '重新诊断'}
          </button>
        </div>
      </div>

      <div className="skill-diagnostics-section">
        <div className="skill-diagnostics-section-head">
          <span className="skill-diagnostics-section-title">规则</span>
          <span className="skill-diagnostics-meta">{findings.length - failed.length} 通过 · {failed.length} 未通过</span>
        </div>
        <div className="skill-diagnostics-rule-list">
          {findings.map(finding => (
            <div className={`skill-diagnostics-rule ${finding.passed ? 'passed' : 'failed'}`} key={finding.rule}>
              <span aria-hidden="true" className={`skill-diagnostics-status ${finding.passed ? 'ok' : 'error'}`}>{finding.passed ? '✓' : '!'}</span>
              <div>
                <strong>{finding.label}</strong>
                <span>{finding.message}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <StudioConflictsSection failed={failed} />
    </div>
  )
}

/** The 诊断 tab of a skill's detail. */
export function StudioSkillDiagnosticsPanel({ report, running, onDiagnose }: StudioSkillDiagnosticsRun) {
  if (report === null) {
    return (
      <div className="skill-diagnostics-panel">
        <div className="skill-diagnostics-empty">
          <strong>尚未诊断</strong>
          <button className="action-button action-button-primary" disabled={running} onClick={onDiagnose} type="button">
            {running ? '诊断中…' : '开始诊断'}
          </button>
        </div>
      </div>
    )
  }
  // A new run is a new report: its conflicts open collapsed.
  return <StudioDiagnosticsReport key={report.generatedAt} onDiagnose={onDiagnose} report={report} running={running} />
}
