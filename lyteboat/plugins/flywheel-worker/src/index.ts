/**
 * @lyteboat/flywheel-worker — the standing work of the scoring process: it
 * finds ended turns in the turn metrics and queues a scoring job for each,
 * leases jobs within each agent's token budget and has the judge score them,
 * and purges what outlived its retention. It writes no SQL of its own: every
 * read and write goes through the flywheel store's services.
 * @module @lyteboat/flywheel-worker
 */

import type { Context } from '@deepseek-ai/cordis'

export default class FlywheelWorker {
  constructor(_ctx: Context) {
    throw new Error('lyteboat flywheel worker: not implemented')
  }
}
