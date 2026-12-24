/**
 * @lyteboat/flywheel — lyteboat's scoring process. The bundle patch rides
 * over dsh-base and the business base (@lyteboat/base): it declares the
 * agents, opens the database, and mounts the flywheel's store, judge, and
 * worker. This row runs once the tree has settled: for `lyteboat flywheel` it
 * reports what is being scored and stays; for a command (`status`, `score`,
 * `db export`) it prints the answer and exits.
 * @module @lyteboat/flywheel
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from './startup.ts'

export default class LyteboatFlywheelRunner {
  /** The rows this one reads. */
  static inject = ['lyteboatFlywheelStartup']

  constructor(_ctx: Context) {
    throw new Error('lyteboat flywheel: not implemented')
  }
}
