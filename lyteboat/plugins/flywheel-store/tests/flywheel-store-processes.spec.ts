/**
 * The flywheel store shared by several scoring processes: starting together
 * on a fresh database, and leasing jobs from one queue.
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { MORNING, flywheelDatabaseFile, mountFlywheelStore, syncHelper } from './fixtures/flywheel-store-host.ts'

const PROCESS_SCRIPT = fileURLToPath(new URL('./fixtures/flywheel-store-process.ts', import.meta.url))

// The child loads the packages' TypeScript sources the way vitest does: through tsx, with the source condition.
function runFlywheelStoreProcess(...args: string[]): Promise<unknown> {
  const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', '--conditions=@lyteboat/source', PROCESS_SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
  return new Promise<unknown>((resolve, reject) => {
    child.on('close', (code) => {
      if (code === 0 && stderr === '') resolve(JSON.parse(stdout) as unknown)
      else reject(new Error(`flywheel store process ${args.join(' ')} exited with ${String(code)}: ${stderr}`))
    })
  })
}

// Late enough for every child to have loaded its modules, so they reach the database together.
const startTogether = (): string => String(Date.now() + 1500)

describe('flywheelStore across processes', () => {
  test('four scoring processes starting at the same moment on a fresh database all find the tables ready', async () => {
    const file = flywheelDatabaseFile()
    const startAt = startTogether()

    const printed = await Promise.all([1, 2, 3, 4].map(() => runFlywheelStoreProcess('start', file, startAt)))

    expect(printed).toEqual(Array.from({ length: 4 }, () => ({ available: true, schemaVersion: '0006', timeZone: 'Asia/Shanghai' })))
    const studio = await mountFlywheelStore(file, { migrate: false })
    expect(studio.flywheelStore.availability()).toEqual({ available: true, schemaVersion: '0006', timeZone: 'Asia/Shanghai' })
    expect(await studio.flywheelStoreJobs.counts()).toMatchObject({ evaluate: { queued: 0 } })
  })

  test('three processes leasing from 400 queued jobs lease each job exactly once, with no error', async () => {
    const file = flywheelDatabaseFile()
    const ctx = await mountFlywheelStore(file)
    await syncHelper(ctx)
    await ctx.flywheelStoreJobs.enqueue(Array.from({ length: 400 }, (_, turn) => ({ kind: 'evaluate' as const, agentId: 'helper', sessionId: 's1', turn })), MORNING)
    const startAt = startTogether()

    const printed = await Promise.all([1, 2, 3].map(() => runFlywheelStoreProcess('claim', file, startAt, String(MORNING)) as Promise<{ claimed: string[] }>))

    const claimed = printed.flatMap(line => line.claimed)
    expect(claimed).toHaveLength(400)
    expect(new Set(claimed).size).toBe(400)
    expect(printed.filter(line => line.claimed.length > 0).length).toBeGreaterThan(1)
    const { jobs, total } = await ctx.flywheelStoreJobs.list({ statuses: ['done'], limit: 400 })
    expect(total).toBe(400)
    expect(jobs.every(job => job.attempts === 1 && job.usedTokens === 10)).toBe(true)
    expect((await ctx.flywheelStoreAgents.list(MORNING))[0]?.usedTokensToday).toBe(4000)
  })
})
