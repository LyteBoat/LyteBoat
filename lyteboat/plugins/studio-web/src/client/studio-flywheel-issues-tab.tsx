/**
 * 问题, the 飞轮 page's third tab: the agent's issue ledger, for editors and
 * admins. The status segment is in the URL's `status`; the issues show as a
 * list or grouped by type, and the batch bar offers what every selected
 * issue's status allows. A list cut to the most the Studio answers says so.
 * @module @lyteboat/studio-web/client/studio-flywheel-issues-tab
 */

import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import type { FlywheelIssueStatus } from '@lyteboat/contracts/flywheel'
import type { StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import { studioFlywheelIssueCategory, studioFlywheelIssueGroups, type StudioFlywheelIssueGroup } from './studio-flywheel-issue-groups.ts'
import { studioFlywheelIssueBatchActions, studioFlywheelIssueBatchHint, type StudioFlywheelIssueBatchAction } from './studio-flywheel-issue-selection.ts'
import {
  STUDIO_FLYWHEEL_ISSUES_SHOWN_MAX,
  STUDIO_FLYWHEEL_ISSUE_STATUSES,
  isStudioFlywheelIssueActionAllowed,
  studioFlywheelCategoryLabel,
  studioFlywheelCutListText,
  studioFlywheelIssueStatusLabel,
  studioFlywheelTimeText,
} from './studio-flywheel-labels.ts'
import { studioFlywheelRefusalText } from './studio-flywheel-refusal-copy.ts'
import { StudioFlywheelCountedSegments, StudioFlywheelIssueProgress } from './studio-flywheel-review-primitives.tsx'
import type { StudioFlywheelWorkspace } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightSegmented } from './studio-insight-primitives.tsx'
import { useStudioInsightReading } from './studio-insight-reading.ts'
import { StudioModal } from './studio-modal.tsx'
import { toggledStudioSet } from './studio-toggled-set.ts'

type StudioFlywheelIssueView = 'list' | 'groups'
type StudioFlywheelIssueSegment = FlywheelIssueStatus | 'all'

const ISSUE_VIEWS: readonly { id: StudioFlywheelIssueView; label: string }[] = [{ id: 'list', label: '清单' }, { id: 'groups', label: '按类型分组' }]
/** The statuses the 状态分布 column spreads a group over; a rejected issue is no longer one. */
const GROUP_STATUSES = STUDIO_FLYWHEEL_ISSUE_STATUSES.filter(entry => entry.status !== 'dismissed')
const FIX_VERSION_MAX_LENGTH = 64

const BATCH_BUTTONS: readonly { action: StudioFlywheelIssueBatchAction; label: string }[] = [
  { action: 'convert', label: '转评测用例' },
  { action: 'fix', label: '标记已修复' },
  { action: 'recheck', label: '发起复检' },
  { action: 'verify', label: '标记已解决' },
  { action: 'reopen', label: '标记复发' },
  { action: 'restore', label: '撤销驳回' },
]

function StudioFlywheelIssueRow({ issue, selected, onToggle, onOpen, onConvert }: {
  issue: StudioFlywheelIssue
  selected: boolean
  onToggle(): void
  onOpen(): void
  onConvert(): void
}) {
  const { status } = issue
  return (
    <tr className={`two clickable ${selected ? 'selected' : ''}`} onClick={onOpen}>
      <td onClick={event => event.stopPropagation()}>
        <label className="flywheel-check"><input aria-label="选中" checked={selected} onChange={onToggle} type="checkbox" /></label>
      </td>
      <td className="flywheel-cell-clip">
        <span className="flywheel-cell-name" title={issue.questionExcerpt}>{issue.questionExcerpt ?? '—'}</span>
        <span className="flywheel-cell-id sans" title={issue.reviewName ?? undefined}>深度评审 · {studioFlywheelTimeText(issue.askedAt)}</span>
      </td>
      <td>
        <span className="flywheel-cell-name">{studioFlywheelCategoryLabel(studioFlywheelIssueCategory(issue))}</span>
        {issue.skill !== undefined && <span className="flywheel-cell-id">{issue.skill}</span>}
      </td>
      <td>
        <span className="flywheel-stack">
          <span className="badge">{studioFlywheelIssueStatusLabel(status)}</span>
          <StudioFlywheelIssueProgress status={status} />
        </span>
      </td>
      <td className="flywheel-mono flywheel-small">{issue.fixVersion ?? <span className="flywheel-sub">—</span>}</td>
      <td className="act" onClick={event => event.stopPropagation()}>
        {isStudioFlywheelIssueActionAllowed('convert', status) && issue.caseId === undefined && <button className="flywheel-link" onClick={onConvert} type="button">转用例</button>}
      </td>
    </tr>
  )
}

function StudioFlywheelIssueGroupTable({ groups, onSelectGroup }: { groups: readonly StudioFlywheelIssueGroup[]; onSelectGroup(issueIds: readonly string[]): void }) {
  return (
    <table className="flywheel-table">
      <thead>
        <tr>
          <th style={{ width: 240 }}>问题类型</th>
          <th className="num" style={{ width: 48 }}>条数</th>
          <th style={{ paddingLeft: 24 }}>示例</th>
          <th style={{ width: 400 }}>状态分布</th>
          <th style={{ width: 96 }}>修复版本</th>
          <th aria-label="操作" style={{ width: 64 }} />
        </tr>
      </thead>
      <tbody>
        {groups.map(group => (
          <tr className="two" key={group.key}>
            <td>
              <span className="flywheel-cell-name">{studioFlywheelCategoryLabel(group.category)}</span>
              {group.skill !== null && <span className="flywheel-cell-id">{group.skill}</span>}
            </td>
            <td className="num">{group.count}</td>
            <td className="flywheel-cell-clip" style={{ paddingLeft: 24 }} title={group.sampleQuestion ?? undefined}>{group.sampleQuestion ?? '—'}</td>
            <td className="flywheel-dist">
              {GROUP_STATUSES.map(({ status, label }, index) => (
                <span key={status}>{index > 0 && ' · '}{label} <b className={group.statusCounts[status] === 0 ? 'zero' : undefined}>{group.statusCounts[status]}</b></span>
              ))}
            </td>
            <td className="flywheel-mono flywheel-small">{group.fixVersions.length === 0 ? <span className="flywheel-sub">—</span> : group.fixVersions.join('、')}</td>
            <td className="act">
              <button className="flywheel-link" onClick={() => onSelectGroup(group.issueIds)} type="button">全选本组</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Asks which version the selected issues were fixed in; `onSubmit` gets the version, trimmed and not blank. */
function StudioFlywheelFixVersionDialog({ issueCount, onClose, onSubmit }: { issueCount: number; onClose(): void; onSubmit(fixVersion: string): void }) {
  const [typed, setTyped] = useState('')
  const fixVersion = typed.trim()
  // Under the page's root, where the confirm dialogs are, so nothing of the tab's layout reaches it.
  return createPortal(
    <StudioModal
      footer={(
        <>
          <button className="btn" onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={fixVersion === ''} onClick={() => onSubmit(fixVersion)} type="button">标记已修复</button>
        </>
      )}
      onClose={onClose}
      title="标记已修复"
    >
      <p className="studio-modal-message">{issueCount} 条问题记到哪个修复版本？</p>
      <input
        aria-label="标记已修复"
        className="field-input"
        maxLength={FIX_VERSION_MAX_LENGTH}
        onChange={event => setTyped(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && fixVersion !== '') onSubmit(fixVersion) }}
        placeholder="如 v1.4.2"
        value={typed}
      />
    </StudioModal>,
    document.body,
  )
}

function StudioFlywheelIssueList({ issues, selected, onSelect, onOpen, onConvert }: {
  issues: readonly StudioFlywheelIssue[]
  selected: ReadonlySet<string>
  onSelect(next: ReadonlySet<string>): void
  onOpen(issue: StudioFlywheelIssue): void
  onConvert(issue: StudioFlywheelIssue): void
}) {
  const allSelected = issues.length > 0 && issues.every(issue => selected.has(issue.id))
  return (
    <table className="flywheel-table">
      <thead>
        <tr>
          <th className="flywheel-check-cell">
            <label className="flywheel-check">
              <input aria-label="全选" checked={allSelected} onChange={() => onSelect(allSelected ? new Set() : new Set(issues.map(issue => issue.id)))} type="checkbox" />
            </label>
          </th>
          <th>问题</th>
          <th style={{ width: 240 }}>问题类型</th>
          <th style={{ width: 160 }}>状态</th>
          <th style={{ width: 96 }}>修复版本</th>
          <th aria-label="操作" style={{ width: 56 }} />
        </tr>
      </thead>
      <tbody>
        {issues.map(issue => (
          <StudioFlywheelIssueRow
            issue={issue}
            key={issue.id}
            onConvert={() => onConvert(issue)}
            onOpen={() => onOpen(issue)}
            onToggle={() => onSelect(toggledStudioSet(selected, issue.id))}
            selected={selected.has(issue.id)}
          />
        ))}
      </tbody>
    </table>
  )
}

/** The tab's content. */
export function StudioFlywheelIssuesTab({ workspace }: { workspace: StudioFlywheelWorkspace }) {
  const { agentId, refreshKey, reloadWorkspace, openDrawer, onReviewCreated } = workspace
  const alert = useStudioAlert()
  const confirm = useStudioConfirm()
  const [searchParams, setSearchParams] = useSearchParams()
  const statusParam = searchParams.get('status')
  const segment: StudioFlywheelIssueSegment = STUDIO_FLYWHEEL_ISSUE_STATUSES.find(entry => entry.status === statusParam)?.status ?? 'all'
  const [view, setView] = useState<StudioFlywheelIssueView>('list')
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [askingFixVersion, setAskingFixVersion] = useState(false)
  const reading = useStudioInsightReading(useMemo(() => () => studioApi.flywheelIssues(agentId, segment === 'all' ? undefined : segment), [agentId, segment]), refreshKey)
  const counts = reading.answer?.counts
  const issues = useMemo(() => reading.answer?.issues ?? [], [reading.answer])
  const groups = useMemo(() => studioFlywheelIssueGroups(issues), [issues])
  const selectedIssues = issues.filter(issue => selected.has(issue.id))
  const selectedIds = selectedIssues.map(issue => issue.id)
  const actions = studioFlywheelIssueBatchActions(selectedIssues)
  const hint = studioFlywheelIssueBatchHint(selectedIssues)

  function selectSegment(next: StudioFlywheelIssueSegment): void {
    setSelected(new Set())
    setSearchParams((previous) => {
      const search = new URLSearchParams(previous)
      if (next === 'all') search.delete('status')
      else search.set('status', next)
      return search
    }, { replace: true })
  }

  /** @returns what the write answered; undefined when it was refused. */
  async function runBatch<T>(write: () => Promise<T>, failTitle: string, refusedWrite: 'issues' | 'recheck'): Promise<T | undefined> {
    setBusy(true)
    try {
      const answer = await write()
      setSelected(new Set())
      reloadWorkspace()
      return answer
    } catch (error: unknown) {
      await alert({ title: failTitle, message: studioFlywheelRefusalText(refusedWrite, studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
      // A refusal means the statuses on screen are stale.
      void reading.reload()
      return undefined
    } finally {
      setBusy(false)
    }
  }

  async function markFixed(fixVersion: string): Promise<void> {
    setAskingFixVersion(false)
    await runBatch(() => studioApi.fixFlywheelIssues({ agentId, issueIds: selectedIds, fixVersion }), '标记已修复失败', 'issues')
  }

  async function recheck(): Promise<void> {
    const confirmed = await confirm({
      title: '发起复检',
      message: '深度评审修复之后的新对话，看同类问题还会不会出现。原来那几轮不会重评。会调用评审模型。',
      confirmLabel: '发起复检',
    })
    if (!confirmed) return
    const answer = await runBatch(() => studioApi.verifyFlywheelIssues({ agentId, issueIds: selectedIds, action: 'recheck' }), '发起复检失败', 'recheck')
    if (answer !== undefined && answer.reviewId !== null) onReviewCreated(answer.reviewId)
  }

  async function markVerified(): Promise<void> {
    const confirmed = await confirm({ title: '标记已解决', message: `确认这 ${String(selectedIds.length)} 条问题已经修好，不再出现。`, confirmLabel: '标记已解决' })
    if (confirmed) await runBatch(() => studioApi.verifyFlywheelIssues({ agentId, issueIds: selectedIds, action: 'verified' }), '标记已解决失败', 'issues')
  }

  async function markReopened(): Promise<void> {
    const confirmed = await confirm({ title: '标记复发', message: `这 ${String(selectedIds.length)} 条问题修复之后又出现了，回到待修复。`, confirmLabel: '标记复发' })
    if (confirmed) await runBatch(() => studioApi.verifyFlywheelIssues({ agentId, issueIds: selectedIds, action: 'reopened' }), '标记复发失败', 'issues')
  }

  async function restore(): Promise<void> {
    await runBatch(async () => {
      for (const issueId of selectedIds) await studioApi.confirmFlywheelIssue(issueId, { agentId, state: 'pending' })
    }, '撤销驳回失败', 'issues')
  }

  function runAction(action: StudioFlywheelIssueBatchAction): void {
    switch (action) {
      case 'convert': openDrawer({ kind: 'case', issueIds: selectedIds }); break
      case 'fix': setAskingFixVersion(true); break
      case 'recheck': void recheck(); break
      case 'verify': void markVerified(); break
      case 'reopen': void markReopened(); break
      case 'restore': void restore(); break
    }
  }

  const everyCount = counts === undefined ? undefined : GROUP_STATUSES.reduce((total, { status }) => total + counts[status], 0)
  // The counts are over every issue; the list holds the newest of the segment, at most as many as one answer lists.
  const segmentCount = segment === 'all' ? everyCount : counts?.[segment]
  const listCut = segmentCount !== undefined && issues.length >= STUDIO_FLYWHEEL_ISSUES_SHOWN_MAX && segmentCount > issues.length
  const segments = [
    { id: 'all' as const, label: '全部', count: everyCount },
    ...STUDIO_FLYWHEEL_ISSUE_STATUSES.map(({ status, label }) => ({ id: status, label, count: counts?.[status] })),
  ]

  return (
    <section className="flywheel-section">
      <div className="flywheel-section-head">
        <StudioFlywheelCountedSegments label="问题状态" onChange={selectSegment} options={segments} value={segment} />
        <div className="flywheel-right"><StudioInsightSegmented label="视图" onChange={next => setView(next)} options={ISSUE_VIEWS} value={view} /></div>
      </div>
      {reading.error !== null && <StudioInsightLoadError error={reading.error} onRetry={() => void reading.reload()} />}
      {listCut && <p className="flywheel-note" role="note">{studioFlywheelCutListText(issues.length, segmentCount)}</p>}
      {view === 'list' && selectedIssues.length > 0 && (
        <div className="flywheel-batch">
          <b>已选 {selectedIssues.length} 条</b>
          {BATCH_BUTTONS.filter(button => actions.includes(button.action)).map(({ action, label }) => (
            <button className={`btn ${action === 'convert' ? 'btn-accent' : ''}`} disabled={busy} key={action} onClick={() => runAction(action)} type="button">{label}</button>
          ))}
          {hint !== null && <span className="flywheel-sub flywheel-small">{hint}</span>}
          <button className="flywheel-link" onClick={() => setSelected(new Set())} type="button">清空</button>
        </div>
      )}
      {view === 'groups' && reading.answer !== null && groups.length > 0 && (
        <StudioFlywheelIssueGroupTable
          groups={groups}
          onSelectGroup={(issueIds) => {
            setSelected(new Set(issueIds))
            setView('list')
          }}
        />
      )}
      {view === 'list' && (
        <StudioFlywheelIssueList
          issues={issues}
          onConvert={issue => openDrawer({ kind: 'case', issueIds: [issue.id] })}
          onOpen={issue => openDrawer({ kind: 'turn', target: { sessionId: issue.sessionId, turn: issue.turn, issueId: issue.id } })}
          onSelect={setSelected}
          selected={selected}
        />
      )}
      {reading.answer !== null && issues.length === 0 && <div className="flywheel-empty">当前筛选下没有问题</div>}
      {askingFixVersion && <StudioFlywheelFixVersionDialog issueCount={selectedIds.length} onClose={() => setAskingFixVersion(false)} onSubmit={fixVersion => void markFixed(fixVersion)} />}
    </section>
  )
}
