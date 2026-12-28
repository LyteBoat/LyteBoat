/**
 * Which scoring of one day is unfinished: the day's turns whose scoring job
 * is still queued or running. A job is queued after its turn ended, so only
 * the jobs queued since the day began are read, and each is matched to the
 * day by its turn's metric, which is filed by the turn's start: a turn of the
 * day after is not the day's, whenever its job was queued.
 * @module @lyteboat/flywheel-worker/unfinished-scoring
 */

import type { Context } from '@deepseek-ai/cordis'
import type { LyteboatTurnMetric } from '@lyteboat/contracts'
import type { FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-store/jobs'

/** How many jobs one read asks the store for. */
const JOBS_PER_READ = 500

const turnKeyOf = (turn: Pick<FlywheelTurnRef, 'sessionId' | 'turn'>): string => `${turn.sessionId}\n${String(turn.turn)}`

/**
 * @param ctx - the worker's context.
 * @param agentId - the agent.
 * @param since - the first instant of the day asked about (epoch ms).
 * @returns the turns whose scoring job was queued at or after `since` and is queued or running, of that day or a later one.
 */
export async function readFlywheelUnfinishedScoring(ctx: Context, agentId: string, since: number): Promise<FlywheelTurnRef[]> {
  const turns: FlywheelTurnRef[] = []
  for (let offset = 0; ; offset += JOBS_PER_READ) {
    const { jobs, total } = await ctx.flywheelStoreJobs.list({ agentId, kinds: ['evaluate'], statuses: ['queued', 'running'], createdSince: since, limit: JOBS_PER_READ, offset })
    for (const { target } of jobs) {
      if (target.kind === 'evaluate') turns.push({ agentId: target.agentId, sessionId: target.sessionId, turn: target.turn })
    }
    if (jobs.length === 0 || offset + jobs.length >= total) return turns
  }
}

/**
 * @param unfinished - turns whose scoring is unfinished, as {@link readFlywheelUnfinishedScoring} answers them.
 * @param dayTurns - the metrics of the turns that started on the day.
 * @returns how many of the unfinished turns are the day's.
 */
export function countFlywheelUnfinishedTurnsOf(unfinished: readonly FlywheelTurnRef[], dayTurns: readonly LyteboatTurnMetric[]): number {
  if (unfinished.length === 0) return 0
  const ofDay = new Set(dayTurns.map(turnKeyOf))
  return unfinished.filter(turn => ofDay.has(turnKeyOf(turn))).length
}
