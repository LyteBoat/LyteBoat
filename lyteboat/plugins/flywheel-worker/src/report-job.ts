/**
 * How the worker writes one daily report: it gathers the day's material from
 * the store (the day's statistics and the turns the report may quote), the
 * turn metrics (the day's requests, the day being cut in the agent's time
 * zone as the store records it), and the queue (the day's turns whose scoring
 * job is unfinished), has the judge write the report, and answers what the
 * attempt came to. It ends no job: the job runner writes the attempt's end
 * under its lease.
 * @module @lyteboat/flywheel-worker/report-job
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/agent-catalog'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelDailyReportCoverage, FlywheelDailyReportReference, FlywheelDailyReportStamp, FlywheelJobTarget, FlywheelJudgeFailure, FlywheelJudgeModel } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-judge'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/insight'
import type {} from '@lyteboat/flywheel-store/jobs'
import type {} from '@lyteboat/flywheel-store/reports'
import type {} from '@lyteboat/turn-metrics/reader'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import { countFlywheelUnfinishedTurnsOf, readFlywheelUnfinishedScoring } from './unfinished-scoring.ts'
import { flywheelWorkerClockOf } from './worker-clock.ts'

/** What one attempt at a report came to. */
type FlywheelReportAttemptOutcome =
  | { kind: 'written'; markdown: string; references: FlywheelDailyReportReference[]; coverage: FlywheelDailyReportCoverage; stamp: FlywheelDailyReportStamp; usedTokens: number }
  | { kind: 'failed'; failure: FlywheelJudgeFailure }

/** The gathering of a day's material and the call to the judge. */
export class FlywheelReportJob {
  /**
   * @param ctx - the worker's context.
   * @param reportConfig - how many turns a report may quote.
   */
  constructor(private readonly ctx: Context, private readonly reportConfig: Pick<FlywheelWorkerConfig, 'reportSampleLimit'>) {}

  /**
   * @param report - the agent and the day.
   * @param model - the model the agent is judged with.
   * @param signal - aborts the model call.
   * @returns the report with the turns it cites and its coverage, or the judge's failure.
   * @throws when the store cannot be read or does not know the agent; the attempt is then left to its lease.
   */
  async write(report: Extract<FlywheelJobTarget, { kind: 'report' }>, model: FlywheelJudgeModel, signal: AbortSignal): Promise<FlywheelReportAttemptOutcome> {
    const { agentId, day } = report
    const alignment = await this.ctx.flywheelStoreInsight.alignment({ agentId, fromDay: day, toDay: day, now: Date.now() })
    const samples = await this.ctx.flywheelStoreReports.samples(agentId, day, this.reportConfig.reportSampleLimit)
    const agent = (await this.ctx.flywheelStoreAgents.list()).find(known => known.agentId === agentId)
    if (agent === undefined) throw new Error(`lyteboat flywheel worker: the store knows no agent ${agentId}, whose report of ${day} was asked for`)
    const span = flywheelWorkerClockOf(agent.timeZone).spanOf(day)
    const dayTurns = await this.dayTurnsOf(agentId, day, span)
    const unfinished = await readFlywheelUnfinishedScoring(this.ctx, agentId, span.startedAt)
    const coverage: FlywheelDailyReportCoverage = {
      requestCount: dayTurns === null ? null : dayTurns.length,
      evaluatedTurns: alignment.totals.evaluatedTurns,
      scoredTurns: alignment.totals.scoredTurns,
      // Without the day's metrics a job cannot be told from one of a later day, so every job queued since the day began counts.
      unfinishedTurns: dayTurns === null ? unfinished.length : countFlywheelUnfinishedTurnsOf(unfinished, dayTurns),
    }
    const agentName = this.ctx.agentCatalog.get(agentId)?.name ?? agentId
    const outcome = await this.ctx.flywheelJudge.writeDailyReport({ material: { agentId, agentName, day, coverage, alignment, samples }, model }, signal)
    if (!outcome.ok) return { kind: 'failed', failure: outcome.failure }
    const cited = new Set(outcome.report.citedRefs)
    const references = samples.filter(sample => cited.has(sample.ref)).map(({ sessionId, turn, ref, evaluationId, evaluationRevision }): FlywheelDailyReportReference => ({ agentId, sessionId, turn, ref, evaluationId, evaluationRevision }))
    return { kind: 'written', markdown: outcome.report.markdown, references, coverage, stamp: outcome.report.stamp, usedTokens: outcome.report.usedTokens }
  }

  /** @returns the metrics of the turns the agent started on the day, or null when the turn metrics cannot be read. */
  private async dayTurnsOf(agentId: string, day: string, { startedAt, endedAt }: { startedAt: number; endedAt: number }): Promise<LyteboatTurnMetric[] | null> {
    try {
      // The reader's range includes its end.
      return await this.ctx.turnMetricsReader.records(startedAt, endedAt - 1, agentId)
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: the turn metrics of agent ${agentId} for ${day} cannot be read, so its report has no request count: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }
}
