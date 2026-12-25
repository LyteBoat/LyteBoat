/**
 * The SQL datasource shared by several processes: opening a fresh database
 * at the same moment, taking rows from one queue, waiting for another
 * process's write lock, and meeting tables an older or a newer build migrated.
 */
import { spawn } from 'node:child_process'
import { chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { sql, type Kysely } from 'kysely'
import DatasourceSqlService, { type DatasourceSql } from '@lyteboat/datasource-sql'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import { SAMPLE_OWNER, sampleMigrations, sampleMigrationsWithNotes, type SampleTables } from './fixtures/sample-migrations.ts'

const PROCESS_SCRIPT = fileURLToPath(new URL('./fixtures/datasource-process.ts', import.meta.url))

interface DatasourceProcess {
  /** Resolves with the JSON lines the process printed once it exited with 0; rejects with its stderr otherwise. */
  done: Promise<unknown[]>
  /** Resolves when the process printed its first line. */
  firstLine: Promise<void>
}

// The child loads this package's TypeScript sources the way vitest does: through tsx, with the source condition.
function startDatasourceProcess(...args: string[]): DatasourceProcess {
  const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', '--conditions=@lyteboat/source', PROCESS_SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  let sawLine = (): void => {}
  const firstLine = new Promise<void>((resolve) => { sawLine = resolve })
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
    if (stdout.includes('\n')) sawLine()
  })
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
  const done = new Promise<unknown[]>((resolve, reject) => {
    child.on('close', (code) => {
      if (code === 0 && stderr === '') resolve(stdout.split('\n').filter(line => line !== '').map(line => JSON.parse(line) as unknown))
      else reject(new Error(`datasource process ${args.join(' ')} exited with ${String(code)}: ${stderr}`))
    })
  })
  return { done, firstLine }
}

async function mountDatasource(file: string): Promise<DatasourceSql> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(DatasourceSqlService, { file })
  return ctx.datasourceSql
}

async function openSample(datasource: DatasourceSql): Promise<Kysely<SampleTables>> {
  const opened = await datasource.open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'migrate' })
  if (opened.state !== 'ready') throw new Error(`the sample tables are ${opened.state}`)
  return opened.db
}

function sampleFile(): string {
  return join(lyteboatTempDir('datasource-sql'), 'sample.sqlite')
}

// Late enough for every child to have loaded its modules, so they reach the database together.
const startTogether = (): string => String(Date.now() + 1500)

describe('datasourceSql across processes', () => {
  test('four processes opening a fresh database at the same moment all succeed, and the tables exist once', async () => {
    const file = sampleFile()
    const startAt = startTogether()

    const printed = await Promise.all([1, 2, 3, 4].map(() => startDatasourceProcess('open', file, startAt, 'sample-with-notes').done))

    expect(printed).toEqual(Array.from({ length: 4 }, () => [{ version: '0002', tables: ['sample_notes', 'sample_tasks'] }]))
    const later = await (await mountDatasource(file)).open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrationsWithNotes, mode: 'existing' })
    if (later.state !== 'ready') throw new Error(`the sample tables are ${later.state}`)
    expect((await sql<{ name: string }>`select name from lyteboat_sample_migration order by name`.execute(later.db)).rows).toEqual([{ name: '0001' }, { name: '0002' }])
  })

  test('three processes taking from 400 queued rows take each row exactly once, with no error', async () => {
    const file = sampleFile()
    const db = await openSample(await mountDatasource(file))
    await db.insertInto('sample_tasks').values(Array.from({ length: 400 }, (_, id) => ({ id, status: 'queued', taken_by: null, takes: 0 }))).execute()
    const startAt = startTogether()

    const printed = await Promise.all([1, 2, 3].map(() => startDatasourceProcess('claim', file, startAt).done))

    const taken = printed.flatMap(lines => (lines[0] as { taken: number[] }).taken)
    expect(taken).toHaveLength(400)
    expect(new Set(taken).size).toBe(400)
    expect(printed.filter(lines => (lines[0] as { taken: number[] }).taken.length > 0).length).toBeGreaterThan(1)
    expect(await db.selectFrom('sample_tasks').select(({ fn }) => [fn.sum<number>('takes').as('takes'), fn.max('takes').as('most')]).executeTakeFirst()).toEqual({ takes: 400, most: 1 })
  })

  test('a process waiting 3 s for another process\'s write lock keeps its event loop running, then writes', async () => {
    const file = sampleFile()
    const db = await openSample(await mountDatasource(file))
    const holder = startDatasourceProcess('hold', file, '3000')
    await holder.firstLine
    let longestStallMs = 0
    let lastTick = performance.now()
    const ticking = setInterval(() => {
      const now = performance.now()
      longestStallMs = Math.max(longestStallMs, now - lastTick)
      lastTick = now
    }, 5)
    const startedAt = Date.now()

    await db.transaction().execute(trx => trx.insertInto('sample_tasks').values({ id: 1, status: 'queued', taken_by: null, takes: 0 }).execute())

    clearInterval(ticking)
    await holder.done
    expect(Date.now() - startedAt).toBeGreaterThan(2500)
    expect(longestStallMs).toBeLessThan(250)
    expect(await db.selectFrom('sample_tasks').select('id').execute()).toEqual([{ id: 1 }])
  })

  test('tables a newer build migrated are refused by migrate mode and reported newer by existing mode', async () => {
    const file = sampleFile()
    await startDatasourceProcess('open', file, '0', 'sample-with-notes').done
    const datasource = await mountDatasource(file)

    const existing = await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'existing' })
    const migrating = datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'migrate' })

    expect(existing).toMatchObject({ state: 'newer' })
    await expect(migrating).rejects.toThrow('have migration 0002, which this build does not have (its last is 0001)')
  })

  test('tables an older build migrated are reported older by existing mode and brought up by migrate mode', async () => {
    const file = sampleFile()
    await startDatasourceProcess('open', file, '0', 'sample').done
    const datasource = await mountDatasource(file)

    const existing = await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrationsWithNotes, mode: 'existing' })
    const migrated = await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrationsWithNotes, mode: 'migrate' })

    expect(existing).toMatchObject({ state: 'older', message: expect.stringContaining('are at migration 0001, and this build\'s last is 0002') })
    expect(migrated).toMatchObject({ state: 'ready', version: '0002' })
    expect(await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrationsWithNotes, mode: 'existing' })).toMatchObject({ state: 'ready', version: '0002' })
  })

  test('a missing file is reported missing by existing mode and is not created', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)

    expect(await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'existing' })).toMatchObject({ state: 'missing' })
    expect(existsSync(file)).toBe(false)
  })

  test('a file without write permission is reported read_only by existing mode and refused by migrate mode', async () => {
    const dir = lyteboatTempDir('datasource-sql')
    // The child gives up root before it creates the database, so the directory must let anyone write.
    chmodSync(dir, 0o777)

    const printed = await startDatasourceProcess('read-only', join(dir, 'sample.sqlite'), '0').done

    expect(printed).toEqual([{ existing: 'read_only', migrating: expect.stringContaining('cannot be written') }])
  })
})
