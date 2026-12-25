/**
 * The worker's daily purge: once per day of its time zone, the first time it
 * is asked after the configured time of day, it has the store remove what
 * outlived its retention.
 * @module @lyteboat/flywheel-worker/retention-purge
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/flywheel-store'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import { minutesOfTimeOfDay, type FlywheelWorkerClock } from './worker-clock.ts'

/** The daily purge and the day it last ran. */
export class FlywheelRetentionPurge {
  private readonly purgeAfterMinutes: number
  private purgedDay: string | undefined

  /**
   * @param ctx - the worker's context.
   * @param purgeConfig - when the purge runs and how long things are kept.
   * @param clock - the worker's local clock.
   */
  constructor(private readonly ctx: Context, private readonly purgeConfig: Pick<FlywheelWorkerConfig, 'purgeAfter' | 'retentionDays'>, private readonly clock: FlywheelWorkerClock) {
    this.purgeAfterMinutes = minutesOfTimeOfDay(purgeConfig.purgeAfter)
  }

  /**
   * Purge when today's purge time has passed and today's purge has not run.
   * @param now - the time (epoch ms).
   */
  async purgeIfDue(now: number): Promise<void> {
    const { day, minutes } = this.clock.at(now)
    if (minutes < this.purgeAfterMinutes || this.purgedDay === day) return
    const removed = await this.ctx.flywheelStore.purgeExpired(now, this.purgeConfig.retentionDays)
    this.purgedDay = day
    this.ctx.logger.info(`lyteboat flywheel worker: purged ${String(removed.evidence)} evaluation text(s) and ${String(removed.jobs)} job(s), and cleared ${String(removed.reports)} daily report(s), older than ${String(this.purgeConfig.retentionDays)} day(s)`)
  }
}
