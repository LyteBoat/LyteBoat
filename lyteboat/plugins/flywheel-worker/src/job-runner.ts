/**
 * How the worker runs queued jobs: up to `concurrency` slots, each leasing one
 * job at a time within its agent's token budgets and idling when nothing is
 * runnable. A scoring job reads its turn's material from the session log, has
 * the judge score it, and stores the judging with the job's end; an attempt
 * that cannot finish is put back in the queue or ends the job with a code.
 *
 * A running job's lease is renewed at a third of its length. When a renewal
 * is refused (a later lease owns the job) the attempt's model call is aborted
 * and the attempt still reports what it used: the store refuses the write of
 * a lease that no longer owns its job and counts the tokens. An attempt cut
 * off because the worker stops writes nothing: its lease lapses, another
 * attempt takes the job, and the tokens of the model calls that were under
 * way or finished in that attempt are not counted against the budget.
 * @module @lyteboat/flywheel-worker/job-runner
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  FlywheelAgentProfile,
  FlywheelJobClaim,
  FlywheelTurnJudging,
  FlywheelTurnMaterial,
  FlywheelTurnRef,
} from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/flywheel-judge'
import type {} from '@lyteboat/flywheel-store'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/jobs'
import type {} from '@lyteboat/session-index'
import { abortableDelay } from './abortable-delay.ts'
import { flywheelEvaluationRecordOf } from './evaluation-record.ts'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import type { FlywheelServedAgents } from './served-agents.ts'

/** One leased job while its attempt runs. */
interface FlywheelJobAttempt {
  /** The lease, as last renewed. */
  claim: FlywheelJobClaim
  /** Aborts when the worker stops or a later lease owns the job: the attempt's model call ends. */
  signal: AbortSignal
  /** Aborts when the worker stops: nothing is written after it. */
  stopping: AbortSignal
  /** True once the attempt began writing its end: the store's answer to that write says who owns the job, so the lease is renewed no more. */
  ending: boolean
  startedAt: number
}

/** How an attempt is put back in the queue. */
interface FlywheelJobPutBack {
  delayMs: number
  errorCode: string
  countsAsAttempt: boolean
  usedTokens?: number
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** The worker's job slots. */
export class FlywheelJobRunner {
  constructor(
    private readonly ctx: Context,
    private readonly runnerConfig: FlywheelWorkerConfig,
    private readonly agents: FlywheelServedAgents,
    private readonly workerId: string,
  ) {}

  /**
   * Run the slots until the signal aborts.
   * @param stopping - aborts when the worker stops: idle slots end at once, and running attempts are cut off.
   * @returns once every slot has ended; it never rejects.
   */
  async run(stopping: AbortSignal): Promise<void> {
    await Promise.all(Array.from({ length: this.runnerConfig.concurrency }, () => this.slot(stopping)))
  }

  /**
   * End as failed (`expired`) every job queued longer ago than `jobMaxAgeMs` that still waits or was left running under a lapsed lease.
   * @param now - the time (epoch ms).
   */
  async abandonOverdue(now: number): Promise<void> {
    const abandoned = await this.ctx.flywheelStoreJobs.abandon({ createdBefore: now - this.runnerConfig.jobMaxAgeMs, now })
    if (abandoned > 0) this.ctx.logger.info(`lyteboat flywheel worker: gave up ${String(abandoned)} job(s) that waited longer than ${String(this.runnerConfig.jobMaxAgeMs)} ms`)
  }

  private async slot(stopping: AbortSignal): Promise<void> {
    while (!stopping.aborted) {
      let ran = false
      try {
        ran = await this.runNextJob(stopping)
      } catch (error: unknown) {
        this.ctx.logger.error(`lyteboat flywheel worker: a job attempt failed and is left to its lease: ${messageOf(error)}`)
      }
      if (!ran) await abortableDelay(this.runnerConfig.pollIntervalMs, stopping)
    }
  }

  /** @returns false when nothing was runnable within budget. */
  private async runNextJob(stopping: AbortSignal): Promise<boolean> {
    const { leaseMs, reserveTokensPerJob, dailyTokenLimit, minuteTokenLimit } = this.runnerConfig
    const agentIds = this.agents.known().filter(agent => agent.model !== undefined).map(agent => agent.agentId)
    if (agentIds.length === 0) return false
    const claim = await this.ctx.flywheelStoreJobs.claim({ workerId: this.workerId, now: Date.now(), leaseMs, reserveTokens: reserveTokensPerJob, dailyTokenLimit, minuteTokenLimit, agentIds, kinds: ['evaluate'] })
    if (claim === undefined) return false
    const leaseLost = new AbortController()
    const attempt: FlywheelJobAttempt = { claim, signal: AbortSignal.any([stopping, leaseLost.signal]), stopping, ending: false, startedAt: Date.now() }
    let renewing = false
    const renewal = setInterval(() => {
      if (renewing || attempt.ending || attempt.signal.aborted) return
      renewing = true
      void this.renewLease(attempt, leaseLost).finally(() => { renewing = false })
    }, Math.max(1, Math.floor(leaseMs / 3)))
    try {
      const { target } = claim.job
      if (target.kind !== 'evaluate') throw new Error(`lyteboat flywheel worker: leased a ${target.kind} job, which it did not ask for`)
      await this.evaluate(attempt, target)
    } finally {
      clearInterval(renewal)
    }
    return true
  }

  private async renewLease(attempt: FlywheelJobAttempt, leaseLost: AbortController): Promise<void> {
    try {
      const renewed = await this.ctx.flywheelStoreJobs.renew(attempt.claim, Date.now(), this.runnerConfig.leaseMs)
      if (renewed !== undefined) {
        attempt.claim = renewed
        return
      }
      // A renewal sent before the attempt's end was written is answered after it: the job has ended, not changed hands.
      if (attempt.ending) return
      if (!attempt.signal.aborted) this.ctx.logger.warn(`lyteboat flywheel worker: job ${attempt.claim.job.id} is owned by a later lease; this attempt is dropped`)
      leaseLost.abort()
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: renewing the lease of job ${attempt.claim.job.id} failed: ${messageOf(error)}`)
    }
  }

  private async evaluate(attempt: FlywheelJobAttempt, turn: FlywheelTurnRef): Promise<void> {
    const { job } = attempt.claim
    const { maxAttempts, scanIntervalMs, retryBaseMs, retryMaxMs } = this.runnerConfig
    if (job.attempts > maxAttempts) return this.fail(attempt, 'attempts_exhausted')
    const agent = this.agents.get(turn.agentId)
    if (agent?.model === undefined) return this.putBack(attempt, { delayMs: scanIntervalMs, errorCode: 'agent_not_served', countsAsAttempt: false })
    const material = await this.materialOf(attempt, turn)
    if (material === undefined) return
    // The log is the authority on how the turn ended: a turn its user cancelled is never judged.
    if (material.outcome === 'aborted') return this.end(attempt, 'cancelled', 'turn_cancelled')
    let profile: FlywheelAgentProfile | undefined
    try {
      profile = this.ctx.flywheelJudge.readAgentProfile(agent.dir)
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: job ${job.id}: the diagnosis file of agent ${turn.agentId} is invalid: ${messageOf(error)}`)
      return this.fail(attempt, 'profile_invalid')
    }
    const capabilities = (await this.ctx.flywheelStoreAgents.capabilities(turn.agentId)).filter(capability => capability.enabled && capability.mergedInto === undefined)
    const outcome = await this.ctx.flywheelJudge.evaluateTurn({ material, capabilities, ...profile === undefined ? {} : { profile }, model: agent.model }, attempt.signal)
    if (outcome.ok) return this.record(attempt, material, outcome.judging)
    const { failure } = outcome
    if (failure.code === 'aborted') return this.settleLostAttempt(attempt, failure.usedTokens)
    this.ctx.logger.warn(`lyteboat flywheel worker: job ${job.id} of agent ${turn.agentId}: the judge failed (${failure.code}, ${failure.retryable ? 'to be retried' : 'final'})`)
    // The message may quote the model's output, which stays out of the standing log.
    this.ctx.logger.debug(`lyteboat flywheel worker: job ${job.id}: the judge's failure: ${failure.message}`)
    if (!failure.retryable) return this.fail(attempt, failure.code, failure.usedTokens)
    const delayMs = Math.min(retryMaxMs, retryBaseMs * 2 ** Math.max(0, job.attempts - 1))
    await this.putBack(attempt, { delayMs, errorCode: failure.code, countsAsAttempt: true, usedTokens: failure.usedTokens })
  }

  /** @returns the turn's material, or undefined when the attempt ended without it. */
  private async materialOf(attempt: FlywheelJobAttempt, turn: FlywheelTurnRef): Promise<FlywheelTurnMaterial | undefined> {
    const { job } = attempt.claim
    const { priorTurns, materialRetryMs, materialGiveUpMs } = this.runnerConfig
    let material: FlywheelTurnMaterial | undefined
    try {
      material = await this.ctx.sessionIndex.turnMaterial(turn, { prior: priorTurns, nextQuestion: false })
    } catch (error: unknown) {
      this.ctx.logger.warn(`lyteboat flywheel worker: job ${job.id}: session ${turn.sessionId} cannot be read: ${messageOf(error)}`)
      await this.fail(attempt, 'session_unreadable')
      return undefined
    }
    if (material !== undefined) return material
    if (Date.now() - job.createdAt > materialGiveUpMs) await this.fail(attempt, 'material_missing')
    else await this.putBack(attempt, { delayMs: materialRetryMs, errorCode: 'material_pending', countsAsAttempt: false })
    return undefined
  }

  private async record(attempt: FlywheelJobAttempt, material: FlywheelTurnMaterial, judging: FlywheelTurnJudging): Promise<void> {
    const evaluationRecord = flywheelEvaluationRecordOf(material, judging, this.runnerConfig.questionExcerptChars)
    await this.write(attempt, 'storing its evaluation', (claim, now) => this.ctx.flywheelStore.recordEvaluation(evaluationRecord, { claim, now, durationMs: now - attempt.startedAt }))
  }

  private fail(attempt: FlywheelJobAttempt, errorCode: string, usedTokens = 0): Promise<void> {
    return this.end(attempt, 'failed', errorCode, usedTokens)
  }

  private end(attempt: FlywheelJobAttempt, status: 'failed' | 'cancelled', errorCode: string, usedTokens = 0): Promise<void> {
    return this.write(attempt, `ending it ${status} (${errorCode})`, (claim, now) => this.ctx.flywheelStoreJobs.finish(claim, { status, now, durationMs: now - attempt.startedAt, usedTokens, errorCode }))
  }

  private putBack(attempt: FlywheelJobAttempt, { delayMs, errorCode, countsAsAttempt, usedTokens = 0 }: FlywheelJobPutBack): Promise<void> {
    return this.write(attempt, `putting it back (${errorCode})`, (claim, now) => this.ctx.flywheelStoreJobs.defer(claim, { now, runAfter: now + delayMs, usedTokens, errorCode, countsAsAttempt }))
  }

  /** Report what an attempt used before a later lease took its job: the store refuses the deferral of a lease that owns nothing and counts the tokens. */
  private async settleLostAttempt(attempt: FlywheelJobAttempt, usedTokens: number): Promise<void> {
    if (attempt.stopping.aborted || usedTokens <= 0) return
    const now = Date.now()
    await this.ctx.flywheelStoreJobs.defer(attempt.claim, { now, runAfter: now, usedTokens, errorCode: 'lease_lost', countsAsAttempt: true })
  }

  /** Write an attempt's end under its lease, unless the worker stops. A lease that no longer owns its job has the store refuse the write and count the attempt's tokens. */
  private async write(attempt: FlywheelJobAttempt, action: string, store: (claim: FlywheelJobClaim, now: number) => Promise<boolean>): Promise<void> {
    if (attempt.stopping.aborted) return
    attempt.ending = true
    if (!await store(attempt.claim, Date.now())) this.ctx.logger.warn(`lyteboat flywheel worker: job ${attempt.claim.job.id} lost its lease before ${action}; only the tokens the attempt used were counted`)
  }
}
