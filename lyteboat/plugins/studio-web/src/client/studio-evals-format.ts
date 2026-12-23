/**
 * How the Evals pages say a run's facts: its pass rate over the cases, its
 * duration, how long ago it started, the case files it covers, the agent's
 * version, and its model.
 * @module @lyteboat/studio-web/client/studio-evals-format
 */

import type { LyteboatAgentIdentity, LyteboatAgentModel } from '@lyteboat/contracts'
import type { StudioEvalCaseFile, StudioEvalCaseResult, StudioEvalRun } from '@lyteboat/contracts/studio'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const WEEK_MS = 7 * DAY_MS

/** The modes as the pages name them. */
export const STUDIO_EVAL_MODE_LABELS: Readonly<Record<StudioEvalRun['mode'], string>> = { real: '真实', replay: '重放' }

/** Whether a run has results to compare, replay, or take a pass rate from: one that finished passed or failed. */
export function studioEvalRunWritten(run: StudioEvalRun): boolean {
  return run.status === 'passed' || run.status === 'failed'
}

/** The share of a written run's cases that passed; null for a run without results. */
export function studioEvalPassRate(run: StudioEvalRun): number | null {
  if (!studioEvalRunWritten(run)) return null
  const { passed, total } = run.cases
  return total === undefined || total === 0 ? 0 : passed / total
}

/** The share of a running run's cases that are done. */
export function studioEvalRunProgress(run: StudioEvalRun): number {
  const { done, total } = run.cases
  return total === undefined || total === 0 ? 0 : Math.min(1, done / total)
}

/** `12.4s`, `2m 5s`, `3m`; `—` for none. */
export function formatStudioEvalDuration(ms: number | undefined): string {
  if (ms === undefined || ms <= 0) return '—'
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const whole = Math.round(seconds)
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  return rest > 0 ? `${String(minutes)}m ${String(rest)}s` : `${String(minutes)}m`
}

/** `刚刚`, `5 分钟前`, `3 小时前`, `2 天前`, `2 周前`; the date past 30 days. */
export function formatStudioEvalAge(epochMs: number, now = Date.now()): string {
  const age = now - epochMs
  if (age < MINUTE_MS) return '刚刚'
  if (age < HOUR_MS) return `${String(Math.floor(age / MINUTE_MS))} 分钟前`
  if (age < DAY_MS) return `${String(Math.floor(age / HOUR_MS))} 小时前`
  if (age < WEEK_MS) return `${String(Math.floor(age / DAY_MS))} 天前`
  if (age < 30 * DAY_MS) return `${String(Math.floor(age / WEEK_MS))} 周前`
  return new Date(epochMs).toLocaleDateString()
}

/** The case files a run covers: every file with cases, or those that hold the cases it was asked for. */
export function studioEvalRunFiles(run: StudioEvalRun, caseFiles: readonly StudioEvalCaseFile[]): string[] {
  const { caseIds } = run
  return caseFiles
    .filter(file => caseIds === undefined ? file.cases.length > 0 : file.cases.some(evalCase => caseIds.includes(evalCase.id)))
    .map(file => file.file)
}

/**
 * The agent's latest written run over every case, whose pass rate the case
 * files show; a run of some cases only (a trial) says nothing about a file.
 * @param runs - newest first.
 */
export function studioEvalLatestFullRun(runs: readonly StudioEvalRun[]): StudioEvalRun | undefined {
  return runs.find(run => run.caseIds === undefined && studioEvalRunWritten(run))
}

/**
 * The share of a file's cases that passed in a run.
 * @param results - the run's cases, of every file.
 * @returns null when the run had none of the file's cases.
 */
export function studioEvalFilePassRate(file: StudioEvalCaseFile, results: readonly StudioEvalCaseResult[]): number | null {
  const ids = new Set(file.cases.map(({ id }) => id))
  const own = results.filter(result => ids.has(result.caseId))
  return own.length === 0 ? null : own.filter(result => result.pass).length / own.length
}

/** How many of a case's turns passed. */
export function studioEvalPassedTurns(result: StudioEvalCaseResult): number {
  return result.turns.filter(turn => turn.pass).length
}

/** `v1.4.0`, or that the agent names no version; `未记录` before the run records one. */
export function studioEvalAgentVersion(agent: LyteboatAgentIdentity | undefined): string {
  if (agent === undefined) return '未记录'
  return agent.version === undefined ? '未标版本' : `v${agent.version}`
}

/** `sha256:0123…` → `01234567`. */
export function studioEvalShortDigest(digest: string): string {
  return digest.replace(/^sha256:/u, '').slice(0, 8)
}

/** `deepseek/deepseek-chat`, with the reasoning effort after a dot when set. */
export function studioEvalModelLabel(model: LyteboatAgentModel): string {
  return `${model.provider}/${model.model}${model.reasoningEffort === undefined ? '' : ` · ${model.reasoningEffort}`}`
}
