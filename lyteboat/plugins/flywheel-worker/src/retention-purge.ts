/**
 * The worker's daily purge: once per day of its time zone, the first time it
 * is asked after the configured time of day, it has the store remove what
 * outlived its retention.
 * @module @lyteboat/flywheel-worker/retention-purge
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@lyteboat/flywheel-store'
import type { FlywheelWorkerConfig } from './flywheel-worker-config.ts'

/** The daily purge and the day it last ran. */
export class FlywheelRetentionPurge {
  private readonly localClock: Intl.DateTimeFormat
  private readonly purgeAfterMinutes: number
  private purgedDay: string | undefined

  /**
   * @param ctx - the worker's context.
   * @param purgeConfig - when the purge runs and how long things are kept.
   * @throws when the time zone is not one the runtime knows.
   */
  constructor(private readonly ctx: Context, private readonly purgeConfig: Pick<FlywheelWorkerConfig, 'purgeAfter' | 'timeZone' | 'retentionDays'>) {
    try {
      this.localClock = new Intl.DateTimeFormat('en-CA', { timeZone: purgeConfig.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    } catch {
      // Intl rejects only the time zone here; every other option is a literal.
      throw new Error(`lyteboat flywheel worker: timeZone ${JSON.stringify(purgeConfig.timeZone)} is not an IANA time zone`)
    }
    const [hours = 0, minutes = 0] = purgeConfig.purgeAfter.split(':').map(Number)
    this.purgeAfterMinutes = hours * 60 + minutes
  }

  /**
   * Purge when today's purge time has passed and today's purge has not run.
   * @param now - the time (epoch ms).
   */
  async purgeIfDue(now: number): Promise<void> {
    const parts = new Map(this.localClock.formatToParts(now).map(part => [part.type, part.value]))
    const day = `${parts.get('year') ?? ''}-${parts.get('month') ?? ''}-${parts.get('day') ?? ''}`
    const minutes = Number(parts.get('hour')) * 60 + Number(parts.get('minute'))
    if (minutes < this.purgeAfterMinutes || this.purgedDay === day) return
    const removed = await this.ctx.flywheelStore.purgeExpired(now, this.purgeConfig.retentionDays)
    this.purgedDay = day
    this.ctx.logger.info(`lyteboat flywheel worker: purged ${String(removed.evidence)} evaluation text(s) and ${String(removed.jobs)} job(s) older than ${String(this.purgeConfig.retentionDays)} day(s)`)
  }
}
