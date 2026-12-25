/**
 * One scoring process sharing the flywheel's database with others, for the
 * store's multi-process tests. It mounts the datasource and the store's
 * services on a bare context, waits for the agreed start time, does what its
 * first argument says, and prints one JSON line.
 *
 *   start <file> <startAt>           migrate the tables and report the store's availability
 *   claim <file> <startAt> <clock>   lease and finish jobs one at a time until none is runnable, all at the time <clock>
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import FlywheelStoreService from '@lyteboat/flywheel-store'
import FlywheelStoreJobsService from '@lyteboat/flywheel-store/jobs'

const [action, file, startAt, clock] = process.argv.slice(2)
if (action === undefined || file === undefined || startAt === undefined) throw new Error('usage: flywheel-store-process <start|claim> <file> <startAt> [clock]')

const ctx = new Context()
await ctx.plugin(DatasourceSqlService, { file })
await sleep(Math.max(0, Number(startAt) - Date.now()))
await ctx.plugin(FlywheelStoreService, { migrate: true })
await ctx.plugin(FlywheelStoreJobsService)
const print = (line: unknown): void => { process.stdout.write(`${JSON.stringify(line)}\n`) }

if (action === 'start') {
  print(ctx.flywheelStore.availability())
} else {
  const workerId = `worker-${String(process.pid)}`
  const claimed: string[] = []
  // One fixed time for every write, so the day and the minute the tokens count in do not depend on when the test runs.
  const now = Number(clock)
  for (;;) {
    const claim = await ctx.flywheelStoreJobs.claim({ workerId, now, leaseMs: 120_000, reserveTokens: 1000, dailyTokenLimit: 10_000_000, minuteTokenLimit: 10_000_000 })
    if (claim === undefined) break
    claimed.push(claim.job.id)
    if (!await ctx.flywheelStoreJobs.finish(claim, { status: 'done', now, durationMs: 0, usedTokens: 10 })) throw new Error(`the lease on ${claim.job.id} was lost`)
  }
  print({ claimed })
}
await ctx.fiber.dispose()
