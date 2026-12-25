/**
 * The worker's daily purge: once per day of the time zone the database's days
 * are cut in, the first time it is asked after the configured time of day,
 * it has the store remove what outlived its retention.
 * @module @lyteboat/flywheel-worker/retention-purge
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/flywheel-store'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'
import { flywheelWorkerClockOf, minutesOfTimeOfDay } from './worker-clock.ts'

/** The daily purge and the day it last ran. */
export class FlywheelRetentionPurge {
  private readonly purgeAfterMinutes: number
  private purgedDay: string | undefined

  /**
   * @param ctx - the worker's context.
   * @param purgeConfig - when the purge runs and how long things are kept.
   */
  constructor(private readonly ctx: Context, private readonly purgeConfig: Pick<FlywheelWorkerConfig, 'purgeAfter' | 'retentionDays'>) {
    this.purgeAfterMinutes = minutesOfTimeOfDay(purgeConfig.purgeAfter)
  }

  /**
   * Purge when today's purge time has passed and today's purge has not run.
   * @param now - the time (epoch ms).
   * @throws when the store's tables are not usable.
   */
  async purgeIfDue(now: number): Promise<void> {
    const database = this.ctx.flywheelStore.availability()
    if (!database.available) throw new Error(`the flywheel's tables are not usable (${database.reason}): ${database.message}`)
    const { day, minutes } = flywheelWorkerClockOf(database.timeZone).at(now)
    if (minutes < this.purgeAfterMinutes || this.purgedDay === day) return
    const removed = await this.ctx.flywheelStore.purgeExpired(now, this.purgeConfig.retentionDays)
    this.purgedDay = day
    this.ctx.logger.info(`lyteboat flywheel worker: purged ${String(removed.evidence)} evaluation text(s) and ${String(removed.jobs)} job(s), and cleared ${String(removed.reports)} daily report(s), older than ${String(this.purgeConfig.retentionDays)} day(s)`)
  }
}
