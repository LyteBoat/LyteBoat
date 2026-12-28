/**
 * When the worker asks for a daily report: once the time in the agent's time
 * zone has passed `reportAfter`, for the agent's yesterday, for every served
 * agent whose scoring is enabled and not paused and whose yesterday has no
 * report attempt yet. A day with a judged turn gets its report as soon as its
 * scoring is finished: the scan has passed the day's end, and no scoring job
 * of a turn of that day waits or runs. The jobs of today's turns hold nothing
 * up. While the day's scoring is unfinished the report waits, until
 * `reportDeadline`; from then on it is asked for with what is judged. A day
 * without a judged turn gets a report only when the deadline finds scoring
 * unfinished and the turn metrics hold a turn of that day to score; otherwise
 * it gets none. No day before yesterday is made up.
 * @module @lyteboat/flywheel-worker/report-schedule
 */

import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelAgentState } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/insight'
import type {} from '@lyteboat/flywheel-store/jobs'
import type {} from '@lyteboat/flywheel-store/reports'
import type {} from '@lyteboat/turn-metrics/reader'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import type { FlywheelServedAgent } from './served-agents.ts'
import { isFlywheelScoredTurn } from './turn-discovery.ts'
import { countFlywheelUnfinishedTurnsOf, readFlywheelUnfinishedScoring } from './unfinished-scoring.ts'
import { flywheelWorkerClockOf, minutesOfTimeOfDay } from './worker-clock.ts'

/** The daily reports' schedule, and the day each agent was last settled for. */
export class FlywheelReportSchedule {
  private readonly reportAfterMinutes: number
  private readonly reportDeadlineMinutes: number
  /** By agent, the day whose report this process need not look at again: it has an attempt, or it passed the deadline with nothing to report. */
  private readonly settledDays = new Map<string, string>()

  /**
   * @param ctx - the worker's context.
   * @param scheduleConfig - the two times of day.
   */
  constructor(private readonly ctx: Context, scheduleConfig: Pick<FlywheelWorkerConfig, 'reportAfter' | 'reportDeadline'>) {
    this.reportAfterMinutes = minutesOfTimeOfDay(scheduleConfig.reportAfter)
    this.reportDeadlineMinutes = minutesOfTimeOfDay(scheduleConfig.reportDeadline)
  }

  /**
   * Ask for yesterday's report of every agent it is due for. An agent that
   * fails is logged and looked at again by the next call.
   * @param agents - the agents the store knows from this worker.
   * @param now - the time (epoch ms).
   */
  async beginDueReports(agents: readonly FlywheelServedAgent[], now: number): Promise<void> {
    const judged = agents.filter(agent => agent.model !== undefined)
    if (judged.length === 0) return
    const states = new Map((await this.ctx.flywheelStoreAgents.list(now)).map(state => [state.agentId, state]))
    for (const { agentId } of judged) {
      const state = states.get(agentId)
      // A paused agent's jobs are not leased, so its report waits with them until it is resumed.
      if (state?.enabled !== true || state.paused) continue
      const clock = flywheelWorkerClockOf(state.timeZone)
      const { day: today, minutes } = clock.at(now)
      if (minutes < this.reportAfterMinutes) continue
      const yesterday = clock.dayBefore(today)
      if (this.settledDays.get(agentId) === yesterday) continue
      try {
        if (await this.settle(state, yesterday, { now, pastDeadline: minutes >= this.reportDeadlineMinutes })) this.settledDays.set(agentId, yesterday)
      } catch (error: unknown) {
        this.ctx.logger.warn(`lyteboat flywheel worker: the report of agent ${agentId} for ${yesterday} was not asked for: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** @returns whether the day needs no further look: it has an attempt, or the deadline passed with nothing to report. */
  private async settle(agent: FlywheelAgentState, day: string, time: { now: number; pastDeadline: boolean }): Promise<boolean> {
    const { agentId } = agent
    if ((await this.ctx.flywheelStoreReports.read(agentId, day)).latestRevision !== 0) return true
    const [judged] = await this.ctx.flywheelStoreInsight.trends(agentId, { fromDay: day, toDay: day })
    const hasJudgedTurn = (judged?.evaluatedCount ?? 0) > 0
    const unfinished = await this.hasUnfinishedScoring(agent, day)
    // A turn that started yesterday and ended after midnight is found by a later scan, so the day stays open until the deadline.
    if (!time.pastDeadline && (unfinished || !hasJudgedTurn)) return false
    // Unfinished may mean only that the scan has not passed the day's end: a report of a day nothing was judged on needs a turn of that day to score.
    if (!hasJudgedTurn && !(unfinished && await this.hasTurnToScore(agent, day))) return true
    const start = await this.ctx.flywheelStoreReports.begin({ agentId, day, expectedRevision: 0, now: time.now })
    // Refused: another process asked first, which settles the day just the same.
    if (start.ok) this.ctx.logger.info(`lyteboat flywheel worker: asked for the report of agent ${agentId} for ${day}${unfinished ? ' while scoring is unfinished' : ''}`)
    return true
  }

  private async hasTurnToScore(agent: FlywheelAgentState, day: string): Promise<boolean> {
    const { startedAt, endedAt } = flywheelWorkerClockOf(agent.timeZone).spanOf(day)
    // The reader's range includes its end.
    const turns = await this.ctx.turnMetricsReader.records(startedAt, endedAt - 1, agent.agentId)
    return turns.some(turn => turn.startedAt >= agent.startedAt && isFlywheelScoredTurn(turn))
  }

  private async hasUnfinishedScoring(agent: FlywheelAgentState, day: string): Promise<boolean> {
    const { startedAt, endedAt } = flywheelWorkerClockOf(agent.timeZone).spanOf(day)
    if (agent.scannedTo < endedAt) return true
    const unfinished = await readFlywheelUnfinishedScoring(this.ctx, agent.agentId, startedAt)
    if (unfinished.length === 0) return false
    // The reader's range includes its end.
    return countFlywheelUnfinishedTurnsOf(unfinished, await this.ctx.turnMetricsReader.records(startedAt, endedAt - 1, agent.agentId)) > 0
  }
}
