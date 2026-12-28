/**
 * 转评测用例, the drawer that turns issues into eval cases: each issue's
 * redacted draft, with a test value asked for every request-context field,
 * its questions, and the checks on its target turn, edited and written into
 * the agent's `evals/`. Each draft is read on its own: an issue whose draft
 * does not read says why, and the others are edited and saved. 「AI 生成全部」
 * has the scoring process draft the questions and the checks; the drawer
 * reads the drafts again until each one is written or has failed, and stops
 * when no scoring process serves the agent or a reading fails. Saving does
 * not wait for those drafts, and one that arrives after a save is dropped. A
 * case that could not be written stays in the drawer with why. A case
 * refused because a test value is the logged request's own is written once
 * the person confirms the fields named: the drawer then sends it again with
 * those places acknowledged.
 * @module @lyteboat/studio-web/client/studio-flywheel-case-drawer
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudioFlywheelCaseDraftAnswer, StudioFlywheelCaseWriteAnswer, StudioFlywheelIssue } from '@lyteboat/contracts/studio-flywheel'
import { studioApi, studioErrorCode, studioErrorMessage, studioErrorReason } from './studio-api-client.ts'
import { useStudioPolling } from './studio-call-state.ts'
import { useStudioAlert, useStudioConfirm } from './studio-confirm-dialog.tsx'
import { STUDIO_EVAL_OUTCOME_LABELS } from './studio-evals-check-copy.ts'
import {
  STUDIO_FLYWHEEL_CASE_CHECK_KINDS,
  STUDIO_FLYWHEEL_CASE_OUTCOMES,
  studioFlywheelCaseAcknowledgmentOf,
  studioFlywheelCaseCheckLabel,
  studioFlywheelCaseCheckPlaceholder,
  studioFlywheelCaseCheckProblem,
  studioFlywheelCaseContextValue,
  studioFlywheelCaseDraftsRead,
  studioFlywheelCaseDrawerActions,
  studioFlywheelCaseEditOf,
  studioFlywheelCaseTurnLabel,
  studioFlywheelCaseWriteOf,
  withStudioFlywheelCaseTurnAdded,
  type StudioFlywheelCaseCheck,
  type StudioFlywheelCaseCheckKind,
  type StudioFlywheelCaseEdit,
} from './studio-flywheel-case-draft.ts'
import { studioFlywheelShortId } from './studio-flywheel-labels.ts'
import { STUDIO_FLYWHEEL_UNSERVED_TEXT, studioFlywheelCaseRefusalText } from './studio-flywheel-refusal-copy.ts'
import { studioFlywheelWriteErrorText } from './studio-flywheel-run-progress.ts'
import type { StudioFlywheelDrawerContext } from './studio-flywheel-workspace.ts'
import { StudioInsightLoadError, StudioInsightSectionHead } from './studio-insight-primitives.tsx'
import { StudioOverflowMenu } from './studio-overflow-menu.tsx'
import { StudioSideDrawer } from './studio-side-drawer.tsx'

const DRAFT_POLL_MS = 2000
const UNSAVABLE_HINT = '每条问题都要填好请求上下文，并且至少有一条写了期望的检查项'

/** Why a draft did not read or a case was not written: in the page's words, and as the Studio said it, which the line shows on hover. */
interface StudioFlywheelCaseProblem {
  text: string
  said: string
}

/** One issue of the drawer: what its head says, and its case as edited. */
interface StudioFlywheelCaseEntry {
  issueId: string
  /** The issue as the ledger lists it; undefined when the ledger's list does not reach it. */
  issue: StudioFlywheelIssue | undefined
  /** The tools the draft read off the log expects the turn to call. */
  tools: readonly string[]
  /** The case as edited; null when the issue's draft did not read, which leaves nothing to edit or save. */
  edit: StudioFlywheelCaseEdit | null
  /** Why the draft did not read, or why the last save did not write the case. */
  problem: StudioFlywheelCaseProblem | null
}

/** A draft as one call read it: the answer, or why there is none. */
type StudioFlywheelCaseDraftReading = { issueId: string } & ({ read: true; answer: StudioFlywheelCaseDraftAnswer } | { read: false; problem: StudioFlywheelCaseProblem })

/** A refusal is worded for the page; a call that did not get through keeps the error's own message, as every reading of the page shows it. */
function draftProblemOf(error: unknown): StudioFlywheelCaseProblem {
  const said = studioErrorMessage(error)
  const code = studioErrorCode(error)
  return { text: code === 'conflict' || code === 'not_found' ? studioFlywheelCaseRefusalText(said) : said, said }
}

function readCaseDraft(agentId: string, issueId: string): Promise<StudioFlywheelCaseDraftReading> {
  return studioApi.flywheelCaseDraft(agentId, issueId).then(
    (answer): StudioFlywheelCaseDraftReading => ({ issueId, read: true, answer }),
    (error: unknown): StudioFlywheelCaseDraftReading => ({ issueId, read: false, problem: draftProblemOf(error) }),
  )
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

function StudioFlywheelCaseEditor({ edit, onChange, newCheckId }: { edit: StudioFlywheelCaseEdit; onChange(next: StudioFlywheelCaseEdit): void; newCheckId(): string }) {
  const addedKind: StudioFlywheelCaseCheckKind = 'text.includes'
  return (
    <>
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
  const { issue, edit, problem } = entry
  return (
    <section className="flywheel-dsection" style={ordinal === 1 ? { marginTop: 0 } : undefined}>
      <StudioInsightSectionHead
        count={(
          <>
            {issue === undefined ? studioFlywheelShortId(entry.issueId) : <>{studioFlywheelShortId(issue.sessionId)} · 第 {issue.turn} 轮</>}
            <span className="flywheel-sub flywheel-small" style={{ marginLeft: 8, fontFamily: 'var(--sans)' }}>
              技能 {issue?.skill === undefined ? '无' : <span className="flywheel-mono">{issue.skill}</span>} · 工具 {entry.tools.length === 0 ? '无' : entry.tools.join('、')}
            </span>
          </>
        )}
        title={`问题 ${String(ordinal)}`}
      >
        {generating && <span className="flywheel-sub flywheel-small">AI 生成中</span>}
      </StudioInsightSectionHead>
      {problem !== null && <div className="flywheel-error" role="alert" title={problem.said}>{edit === null ? '没有读到草稿' : '没有写入'}：{problem.text}</div>}
      {edit !== null && <StudioFlywheelCaseEditor edit={edit} newCheckId={newCheckId} onChange={onChange} />}
    </section>
  )
}

function entryOf(reading: StudioFlywheelCaseDraftReading, issue: StudioFlywheelIssue | undefined): StudioFlywheelCaseEntry {
  const { issueId } = reading
  if (!reading.read) return { issueId, issue, tools: [], edit: null, problem: reading.problem }
  const { draft } = reading.answer
  return { issueId, issue, tools: draft.expect.tools?.called ?? [], edit: studioFlywheelCaseEditOf(issueId, draft), problem: null }
}

/** `evals/<case id>.yml`, however the Studio wrote the file's place. */
function writtenFileText(file: string): string {
  return file.startsWith('evals/') ? file : `evals/${file}`
}

/** @param issueIds - the issues to write cases for. */
export function StudioFlywheelCaseDrawer({ context, issueIds, onClose }: { context: StudioFlywheelDrawerContext; issueIds: readonly string[]; onClose(): void }) {
  const { agentId, reloadWorkspace } = context
  const alert = useStudioAlert()
  const confirm = useStudioConfirm()
  const [entries, setEntries] = useState<StudioFlywheelCaseEntry[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadTick, setLoadTick] = useState(0)
  const [awaited, setAwaited] = useState<ReadonlySet<string>>(() => new Set())
  const [pollFailure, setPollFailure] = useState<{ issueIds: readonly string[]; message: string } | null>(null)
  const [writtenFiles, setWrittenFiles] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  const checkSeq = useRef(0)
  const mounted = useRef(true)
  // What a reading that is on its way compares its answers with: a save empties it at once, before the next render.
  const awaitedNow = useRef<ReadonlySet<string>>(awaited)
  const issueKey = issueIds.join(',')

  const awaitDrafts = useCallback((ids: readonly string[]): void => {
    const next = new Set(ids)
    awaitedNow.current = next
    setAwaited(next)
  }, [])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    const ids = issueKey === '' ? [] : issueKey.split(',')
    setLoadError(null)
    setEntries(null)
    // The head of each issue comes from the ledger; a ledger that cannot be read leaves the heads with the issue's id.
    const ledger = studioApi.flywheelIssues(agentId).then(answer => answer.issues, () => [])
    void Promise.all([ledger, Promise.all(ids.map(id => readCaseDraft(agentId, id)))]).then(([issues, readings]) => {
      if (cancelled) return
      const unread = readings.flatMap(reading => reading.read ? [] : [reading.problem])
      const [firstProblem] = unread
      // Nothing to edit: the drawer says why once, with a retry, as before any draft was read on its own.
      if (firstProblem !== undefined && unread.length === readings.length) {
        setLoadError(firstProblem.text)
        return
      }
      setEntries(readings.map(reading => entryOf(reading, issues.find(issue => issue.id === reading.issueId))))
      // A draft someone asked the model for earlier is still on its way.
      awaitDrafts(readings.flatMap(reading => reading.read && reading.answer.model === 'queued' ? [reading.issueId] : []))
    })
    return () => { cancelled = true }
  }, [agentId, awaitDrafts, issueKey, loadTick])

  const patchEdit = (issueId: string, edit: StudioFlywheelCaseEdit): void => {
    setEntries(current => current === null ? null : current.map(entry => entry.issueId === issueId ? { ...entry, edit } : entry))
  }

  const readDrafts = useCallback(async () => {
    const ids = [...awaited]
    const reading = await Promise.all([
      studioApi.flywheelAgents(),
      Promise.all(ids.map(async issueId => ({ issueId, answer: await studioApi.flywheelCaseDraft(agentId, issueId) }))),
    ]).catch((error: unknown) => studioErrorMessage(error))
    if (!mounted.current) return
    if (typeof reading === 'string') {
      // A reading that fails ends the waiting, with a line that offers to take it up again; a save meanwhile already ended it.
      if (awaitedNow.current.size > 0) {
        setPollFailure({ issueIds: [...awaitedNow.current], message: reading })
        awaitDrafts([])
      }
      return
    }
    const [{ agents }, answers] = reading
    const served = agents.find(agent => agent.agentId === agentId)?.served ?? false
    const read = studioFlywheelCaseDraftsRead(awaitedNow.current, answers, served)
    const drafts = new Map(read.ready.map(({ issueId, draft }) => [issueId, draft]))
    if (drafts.size > 0) {
      setEntries(current => current === null ? null : current.map((entry) => {
        const draft = drafts.get(entry.issueId)
        return draft === undefined || entry.edit === null ? entry : { ...entry, edit: studioFlywheelCaseEditOf(entry.issueId, draft, entry.edit) }
      }))
    }
    awaitDrafts(read.awaited)
    if (read.failed.length > 0) await alert({ title: 'AI 生成失败', message: '模型没有给出能用的结果，原来的内容没有改。', tone: 'danger' })
    else if (read.stranded.length > 0) await alert({ title: 'AI 生成失败', message: STUDIO_FLYWHEEL_UNSERVED_TEXT, tone: 'danger' })
  }, [agentId, alert, awaitDrafts, awaited])

  useStudioPolling(awaited.size > 0, readDrafts, DRAFT_POLL_MS)

  const edits = (entries ?? []).flatMap(entry => entry.edit === null ? [] : [entry.edit])

  async function generateAll(): Promise<void> {
    const ids = edits.map(edit => edit.issueId)
    if (ids.length === 0) return
    setBusy(true)
    setPollFailure(null)
    try {
      await studioApi.requestFlywheelCaseDrafts({ agentId, issueIds: ids })
      awaitDrafts(ids)
    } catch (error: unknown) {
      await alert({ title: 'AI 生成失败', message: studioFlywheelWriteErrorText(studioErrorCode(error), studioErrorMessage(error), studioErrorReason(error)), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  /** Send the cases: a written one leaves the drawer, a refused one stays with why, and so does an issue whose draft never read. */
  async function writeCases(sending: readonly StudioFlywheelCaseEdit[], acknowledged: ReadonlyMap<string, readonly string[]>): Promise<{ files: string[]; cases: StudioFlywheelCaseWriteAnswer['cases'] }> {
    const { cases } = await studioApi.writeFlywheelCases({ agentId, cases: sending.map(edit => studioFlywheelCaseWriteOf(edit, acknowledged.get(edit.issueId))) })
    const files = cases.flatMap(written => written.file === null ? [] : [writtenFileText(written.file)])
    const answered = new Map(cases.map(written => [written.issueId, written]))
    if (files.length > 0) reloadWorkspace()
    setWrittenFiles(current => [...current, ...files])
    setEntries(current => current === null ? null : current.flatMap((entry) => {
      const written = answered.get(entry.issueId)
      if (entry.edit === null || written === undefined) return [entry]
      return written.error === null ? [] : [{ ...entry, problem: { text: studioFlywheelCaseRefusalText(written.error, written.refusal), said: written.error } }]
    }))
    return { files, cases }
  }

  async function save(): Promise<void> {
    if (edits.length === 0) return
    // What is saved is what is on screen: a model's draft that arrives from here on replaces nothing.
    awaitDrafts([])
    setPollFailure(null)
    setBusy(true)
    // Why an earlier save wrote nothing says nothing about this one.
    setEntries(current => current === null ? null : current.map(entry => entry.edit === null ? entry : { ...entry, problem: null }))
    try {
      const first = await writeCases(edits, new Map())
      const files = [...first.files]
      let refused = first.cases.filter(written => written.error !== null).length
      // Values equal to the logged request's go in only when a person says they may: asked once, for every case refused for it.
      const acknowledgment = studioFlywheelCaseAcknowledgmentOf((entries ?? []).map(entry => entry.issueId), first.cases)
      if (acknowledgment !== null && await confirm({ title: '字段填的是线上原值', message: acknowledgment.message, cancelLabel: '返回修改', confirmLabel: '确认写入' })) {
        const again = await writeCases(edits.filter(edit => acknowledgment.paths.has(edit.issueId)), acknowledgment.paths)
        files.push(...again.files)
        refused -= again.files.length
      }
      if (refused === 0) {
        await alert({ title: '已写入评测数据集', message: `已写入 ${files.join('、')}。发布前要重新录制 baseline。` })
        onClose()
      }
    } catch (error: unknown) {
      await alert({ title: '写入评测数据集失败', message: studioErrorMessage(error), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const actions = studioFlywheelCaseDrawerActions(edits, busy, awaited.size)
  return (
    <StudioSideDrawer
      footer={(
        <>
          <button className="btn" onClick={onClose} type="button">取消</button>
          <button className="btn btn-accent" disabled={!actions.save} onClick={() => void save()} title={actions.save || busy ? undefined : UNSAVABLE_HINT} type="button">写入评测数据集</button>
        </>
      )}
      headerActions={<button className="btn" disabled={!actions.generate} onClick={() => void generateAll()} type="button">AI 生成全部</button>}
      onClose={onClose}
      subtitle={`${String(issueIds.length)} 条`}
      title="转评测用例"
      width={880}
    >
      <div className="flywheel-sanitize-bar">
        <span className="badge flywheel-badge-plain">已按配置的格式替换敏感信息</span>
      </div>
      {writtenFiles.length > 0 && <p className="flywheel-note" role="status">已写入 {writtenFiles.join('、')}。发布前要重新录制 baseline。</p>}
      {loadError !== null && <StudioInsightLoadError error={loadError} onRetry={() => setLoadTick(tick => tick + 1)} />}
      {entries === null && loadError === null && <div className="flywheel-empty">载入中…</div>}
      {pollFailure !== null && (
        <div className="flywheel-error" role="alert">
          AI 草稿没有读到，已停止等待：{pollFailure.message}
          <button className="flywheel-link" onClick={() => { awaitDrafts(pollFailure.issueIds); setPollFailure(null) }} style={{ marginLeft: 8 }} type="button">继续等待</button>
        </div>
      )}
      {entries?.map((entry, index) => (
        <StudioFlywheelCaseIssue
          entry={entry}
          generating={awaited.has(entry.issueId)}
          key={entry.issueId}
          newCheckId={() => `added:${String(checkSeq.current++)}`}
          onChange={edit => patchEdit(entry.issueId, edit)}
          ordinal={index + 1}
        />
      ))}
    </StudioSideDrawer>
  )
}
