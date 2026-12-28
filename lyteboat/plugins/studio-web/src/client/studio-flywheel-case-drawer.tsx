/**
 * 转评测用例, the drawer that turns issues into eval cases: each issue's
 * redacted draft, with a test value asked for every request-context field,
 * its questions, and the checks on its target turn, edited and written into
 * the agent's `evals/`. 「AI 生成全部」 has the scoring process draft the
 * questions and the checks; the drawer reads the drafts again until each one
 * is written or has failed, and stops when no scoring process serves the
 * agent. A case that could not be written stays in the drawer with why.
 * @module @lyteboat/studio-web/client/studio-flywheel-case-drawer
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudioFlywheelCaseDraftAnswer, StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert } from './studio-confirm-dialog.tsx'
import { STUDIO_EVAL_OUTCOME_LABELS } from './studio-evals-check-copy.ts'
import {
  STUDIO_FLYWHEEL_CASE_CHECK_KINDS,
  STUDIO_FLYWHEEL_CASE_OUTCOMES,
  isStudioFlywheelCaseSavable,
  studioFlywheelCaseCheckLabel,
  studioFlywheelCaseCheckPlaceholder,
  studioFlywheelCaseCheckProblem,
  studioFlywheelCaseContextValue,
  studioFlywheelCaseEditOf,
  studioFlywheelCaseTurnLabel,
  studioFlywheelCaseWriteOf,
  withStudioFlywheelCaseTurnAdded,
  type StudioFlywheelCaseCheck,
  type StudioFlywheelCaseCheckKind,
  type StudioFlywheelCaseEdit,
} from './studio-flywheel-case-draft.ts'
import { studioFlywheelShortId } from './studio-flywheel-labels.ts'
import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { StudioOverflowMenu } from './studio-overflow-menu.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

const DRAFT_POLL_MS = 2000
const SCORING_NOT_RUNNING = '评分服务没有运行'
const UNSAVABLE_HINT = '每条问题都要填好请求上下文，并且至少有一条写了期望的检查项'

/** One issue of the drawer: what its head says, and its case as edited. */
interface StudioFlywheelCaseEntry {
  /** The issue as the ledger lists it; undefined when the ledger's list does not reach it. */
  issue: StudioFlywheelIssue | undefined
  /** The tools the draft read off the log expects the turn to call. */
  tools: readonly string[]
  edit: StudioFlywheelCaseEdit
  /** Why the last save did not write it. */
  saveError: string | null
}

function StudioFlywheelCaseContext({ edit, onChange }: { edit: StudioFlywheelCaseEdit; onChange(next: StudioFlywheelCaseEdit): void }) {
  if (edit.contextKeys.length === 0) return null
  return (
    <>
      <div className="flywheel-flabel"><span>请求上下文</span></div>
      <p className="flywheel-note">每个字段填一个测试用的值，用例才跑得起来。线上的值不会带进用例，也不要填在这里。</p>
      <div className="studio-flywheel-case-context">
        {edit.contextKeys.map((key) => {
          const typed = edit.context[key] ?? ''
          return (
            <label className="flywheel-field" key={key}>
              <span className="flywheel-mono">{key}</span>
              <input
                aria-invalid={studioFlywheelCaseContextValue(typed) === undefined}
                aria-required="true"
                className="flywheel-input"
                onChange={event => onChange({ ...edit, context: { ...edit.context, [key]: event.target.value } })}
                placeholder="测试值"
                value={typed}
              />
            </label>
          )
        })}
      </div>
    </>
  )
}

function StudioFlywheelCaseCheckValue({ check, onChange }: { check: StudioFlywheelCaseCheck; onChange(value: string): void }) {
  if (check.kind === 'outcome') {
    return (
      <select aria-label="期望" className="flywheel-select" onChange={event => onChange(event.target.value)} style={{ width: '100%' }} value={check.value}>
        <option value="">选一个结局</option>
        {STUDIO_FLYWHEEL_CASE_OUTCOMES.map(outcome => <option key={outcome} value={outcome}>{STUDIO_EVAL_OUTCOME_LABELS[outcome]}</option>)}
      </select>
    )
  }
  const problem = studioFlywheelCaseCheckProblem(check)
  return (
    <input
      aria-invalid={problem !== null}
      aria-label="期望"
      className="flywheel-input"
      onChange={event => onChange(event.target.value)}
      placeholder={studioFlywheelCaseCheckPlaceholder(check.kind)}
      style={{ width: '100%' }}
      title={problem ?? undefined}
      value={check.value}
    />
  )
}

function StudioFlywheelCaseChecks({ checks, onChange, onAdd }: { checks: readonly StudioFlywheelCaseCheck[]; onChange(next: StudioFlywheelCaseCheck[]): void; onAdd(): void }) {
  const patched = (id: string, patch: Partial<StudioFlywheelCaseCheck>): StudioFlywheelCaseCheck[] => checks.map(check => check.id === id ? { ...check, ...patch } : check)
  return (
    <>
      <div className="flywheel-flabel"><span>检查项</span></div>
      {checks.length > 0 && (
        <table className="flywheel-table">
          <thead>
            <tr>
              <th style={{ width: 200 }}>类型</th>
              <th>期望</th>
              <th aria-label="操作" style={{ width: 28 }} />
            </tr>
          </thead>
          <tbody>
            {checks.map(check => (
              <tr key={check.id}>
                <td>
                  <select
                    aria-label="检查项类型"
                    className="flywheel-select"
                    onChange={event => onChange(patched(check.id, { kind: STUDIO_FLYWHEEL_CASE_CHECK_KINDS.find(kind => kind === event.target.value) ?? check.kind, value: '' }))}
                    style={{ minWidth: 188 }}
                    value={check.kind}
                  >
                    {STUDIO_FLYWHEEL_CASE_CHECK_KINDS.map(kind => <option key={kind} value={kind}>{studioFlywheelCaseCheckLabel(kind)}</option>)}
                  </select>
                </td>
                <td><StudioFlywheelCaseCheckValue check={check} onChange={value => onChange(patched(check.id, { value }))} /></td>
                <td className="act">
                  <StudioOverflowMenu items={[{ key: 'remove', label: '删除检查项', onSelect: () => onChange(checks.filter(other => other.id !== check.id)) }]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ paddingTop: 8 }}>
        <button className="flywheel-link" onClick={onAdd} type="button">添加检查项</button>
      </div>
    </>
  )
}

function StudioFlywheelCaseIssue({ entry, ordinal, generating, onChange, newCheckId }: {
  entry: StudioFlywheelCaseEntry
  ordinal: number
  generating: boolean
  onChange(next: StudioFlywheelCaseEdit): void
  newCheckId(): string
}) {
  const { issue, edit } = entry
  const addedKind: StudioFlywheelCaseCheckKind = 'text.includes'
  return (
    <section className="flywheel-dsection" style={ordinal === 1 ? { marginTop: 0 } : undefined}>
      <StudioInsightSectionHead
        count={(
          <>
            {issue === undefined ? studioFlywheelShortId(edit.issueId) : <>{studioFlywheelShortId(issue.sessionId)} · 第 {issue.turn} 轮</>}
            <span className="flywheel-sub flywheel-small" style={{ marginLeft: 8, fontFamily: 'var(--sans)' }}>
              技能 {issue?.skill === undefined ? '无' : <span className="flywheel-mono">{issue.skill}</span>} · 工具 {entry.tools.length === 0 ? '无' : entry.tools.join('、')}
            </span>
          </>
        )}
        title={`问题 ${String(ordinal)}`}
      >
        {generating && <span className="flywheel-sub flywheel-small">AI 生成中</span>}
      </StudioInsightSectionHead>
      {entry.saveError !== null && <div className="flywheel-error" role="alert">没有写入：{entry.saveError}</div>}
      <StudioFlywheelCaseContext edit={edit} onChange={onChange} />
      <div className="flywheel-flabel">
        <span>对话内容</span>
        <button className="flywheel-link" onClick={() => onChange({ ...edit, turns: withStudioFlywheelCaseTurnAdded(edit.turns) })} type="button">添加一轮</button>
      </div>
      {edit.turns.map((text, index) => {
        const label = studioFlywheelCaseTurnLabel(index, edit.turns.length)
        return (
          // The questions have no identity but their place; one is only ever added before the last.
          <div className="flywheel-turnbox" key={index}>
            <span className="flywheel-meta">{label}</span>
            <textarea
              aria-label={label}
              className="flywheel-textarea"
              onChange={event => onChange({ ...edit, turns: edit.turns.map((turn, at) => at === index ? event.target.value : turn) })}
              value={text}
            />
          </div>
        )
      })}
      <StudioFlywheelCaseChecks
        checks={edit.checks}
        onAdd={() => onChange({ ...edit, checks: [...edit.checks, { id: newCheckId(), kind: addedKind, value: '' }] })}
        onChange={checks => onChange({ ...edit, checks })}
      />
    </section>
  )
}

function entryOf(issueId: string, { draft }: StudioFlywheelCaseDraftAnswer, issue: StudioFlywheelIssue | undefined): StudioFlywheelCaseEntry {
  return { issue, tools: draft.expect.tools?.called ?? [], edit: studioFlywheelCaseEditOf(issueId, draft), saveError: null }
}

/** `evals/<case id>.yml`, however the Studio wrote the file's place. */
function writtenFileText(file: string): string {
  return file.startsWith('evals/') ? file : `evals/${file}`
}

/** @param issueIds - the issues to write cases for. */
export function StudioFlywheelCaseDrawer({ context, issueIds, onClose }: { context: StudioFlywheelDrawerContext; issueIds: readonly string[]; onClose(): void }) {
  const { agentId, reloadWorkspace } = context
  const alert = useStudioAlert()
  const [entries, setEntries] = useState<StudioFlywheelCaseEntry[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadTick, setLoadTick] = useState(0)
  const [generating, setGenerating] = useState<ReadonlySet<string>>(() => new Set())
  const [writtenFiles, setWrittenFiles] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const checkSeq = useRef(0)
  const mounted = useRef(true)
  const issueKey = issueIds.join(',')

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    const ids = issueKey === '' ? [] : issueKey.split(',')
    setLoadError(null)
    // The head of each issue comes from the ledger; a ledger that cannot be read leaves the heads with the issue's id.
    const ledger = studioApi.flywheelIssues(agentId).then(answer => answer.issues, () => [])
    void Promise.all([ledger, Promise.all(ids.map(id => studioApi.flywheelCaseDraft(agentId, id)))]).then(
      ([issues, answers]) => {
        if (cancelled) return
        setEntries(ids.flatMap((id, index) => {
          const answer = answers[index]
          return answer === undefined ? [] : [entryOf(id, answer, issues.find(issue => issue.id === id))]
        }))
        // A draft someone asked the model for earlier is still on its way.
        setGenerating(new Set(ids.filter((_, index) => answers[index]?.model === 'queued')))
      },
      (error: unknown) => { if (!cancelled) setLoadError(studioErrorMessage(error)) },
    )
    return () => { cancelled = true }
  }, [agentId, issueKey, loadTick])

  const patchEdit = (issueId: string, edit: StudioFlywheelCaseEdit): void => {
    setEntries(current => current === null ? null : current.map(entry => entry.edit.issueId === issueId ? { ...entry, edit } : entry))
  }

  const readDrafts = useCallback(async () => {
    const ids = [...generating]
    // A reading that failed is made again by the next round.
    const reading = await Promise.all([studioApi.flywheelAgents(), Promise.all(ids.map(id => studioApi.flywheelCaseDraft(agentId, id)))]).catch(() => null)
    if (reading === null || !mounted.current) return
    const [{ agents }, answers] = reading
    const served = agents.find(agent => agent.agentId === agentId)?.served ?? false
    const settled = ids.flatMap((id, index) => {
      const answer = answers[index]
      return answer === undefined || answer.model === 'queued' ? [] : [{ id, answer }]
    })
    const ready = new Map(settled.flatMap(({ id, answer }) => answer.model === 'ready' ? [[id, answer.draft] as const] : []))
    if (ready.size > 0) {
      setEntries(current => current === null ? null : current.map((entry) => {
        const draft = ready.get(entry.edit.issueId)
        return draft === undefined ? entry : { ...entry, edit: studioFlywheelCaseEditOf(entry.edit.issueId, draft, entry.edit) }
      }))
    }
    // Without a scoring process the drafts still queued stay queued; the drawer stops waiting for them.
    setGenerating(new Set(served ? ids.filter(id => !settled.some(entry => entry.id === id)) : []))
    if (settled.length > ready.size) await alert({ title: 'AI 生成失败', message: '模型没有给出能用的结果，原来的内容没有改。', tone: 'danger' })
    else if (!served && settled.length < ids.length) await alert({ title: 'AI 生成失败', message: SCORING_NOT_RUNNING, tone: 'danger' })
  }, [agentId, alert, generating])

  useStudioPolling(generating.size > 0, readDrafts, DRAFT_POLL_MS)

  async function generateAll(): Promise<void> {
    const ids = (entries ?? []).map(entry => entry.edit.issueId)
    if (ids.length === 0) return
    setBusy(true)
    try {
      await studioApi.requestFlywheelCaseDrafts({ agentId, issueIds: ids })
      setGenerating(new Set(ids))
    } catch (error: unknown) {
      await alert({ title: 'AI 生成失败', message: studioErrorCode(error) === 'precondition_failed' ? SCORING_NOT_RUNNING : studioErrorMessage(error), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  async function save(): Promise<void> {
    if (entries === null) return
    setBusy(true)
    try {
      const { cases } = await studioApi.writeFlywheelCases({ agentId, cases: entries.map(entry => studioFlywheelCaseWriteOf(entry.edit)) })
      const files = cases.flatMap(written => written.file === null ? [] : [writtenFileText(written.file)])
      const errors = new Map(cases.flatMap(written => written.error === null ? [] : [[written.issueId, written.error] as const]))
      if (files.length > 0) reloadWorkspace()
      if (errors.size === 0) {
        await alert({ title: '已写入评测数据集', message: `已写入 ${files.join('、')}。发布前要重新录制 baseline。` })
        onClose()
        return
      }
      setWrittenFiles(current => [...current, ...files])
      setEntries(entries.flatMap(entry => {
        const error = errors.get(entry.edit.issueId)
        return error === undefined ? [] : [{ ...entry, saveError: error }]
      }))
    } catch (error: unknown) {
      await alert({ title: '写入评测数据集失败', message: studioErrorMessage(error), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const savable = entries !== null && entries.length > 0 && entries.every(entry => isStudioFlywheelCaseSavable(entry.edit))
  const waiting = busy || generating.size > 0
  return (
    <StudioSideDrawer
      footer={(
        <>
          <button className="btn" onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={!savable || waiting} onClick={() => void save()} title={savable ? undefined : UNSAVABLE_HINT} type="button">写入评测数据集</button>
        </>
      )}
      headerActions={<button className="btn" disabled={entries === null || entries.length === 0 || waiting} onClick={() => void generateAll()} type="button">AI 生成全部</button>}
      onClose={onClose}
      subtitle={`${String(issueIds.length)} 条`}
      title="转评测用例"
      width={880}
    >
      <div className="flywheel-sanitize-bar">
        <span className="badge flywheel-badge-plain">手机号、身份证号、邮箱、账号已替换</span>
      </div>
      {writtenFiles.length > 0 && <p className="flywheel-note" role="status">已写入 {writtenFiles.join('、')}。发布前要重新录制 baseline。</p>}
      {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={() => setLoadTick(tick => tick + 1)} />}
      {entries?.map((entry, index) => (
        <StudioFlywheelCaseIssue
          entry={entry}
          generating={generating.has(entry.edit.issueId)}
          key={entry.edit.issueId}
          newCheckId={() => `added:${String(checkSeq.current++)}`}
          onChange={edit => patchEdit(entry.edit.issueId, edit)}
          ordinal={index + 1}
        />
      ))}
    </StudioSideDrawer>
  )
}
