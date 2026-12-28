/**
 * The SQL datasource in one process: what each open mode finds and does,
 * insert-or-update, taking one row, and the DDL an owner's migrations run.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, test } from 'vitest'
import type { Kysely } from 'kysely'
import { sql } from 'kysely'
import DatasourceSqlService, { type DatasourceSql } from '@lyteboat/datasource-sql'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import { SAMPLE_OWNER, sampleMigrations, sampleMigrationsWithNotes, type SampleTables } from './fixtures/sample-migrations.ts'

async function mountDatasource(file: string, lockWaitMs?: number): Promise<DatasourceSql> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(DatasourceSqlService, lockWaitMs === undefined ? { file } : { file, lockWaitMs })
  return ctx.datasourceSql
}

async function openSample(datasource: DatasourceSql, migrations = sampleMigrations): Promise<Kysely<SampleTables>> {
  const opened = await datasource.open<SampleTables>({ name: SAMPLE_OWNER, migrations, mode: 'migrate' })
  if (opened.state !== 'ready') throw new Error(`the sample tables are ${opened.state}`)
  return opened.db
}

function sampleFile(): string {
  return join(lyteboatTempDir('datasource-sql'), 'db', 'sample.sqlite')
}

describe('datasourceSql.open', () => {
  test('migrate mode creates the database in WAL mode and applies the owner\'s migrations when there is no file', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)

    const opened = await datasource.open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'migrate' })

    expect(opened).toMatchObject({ state: 'ready', version: '0001' })
    const db = await openSample(datasource)
    expect((await sql<{ journal_mode: string }>`pragma journal_mode`.execute(db)).rows).toEqual([{ journal_mode: 'wal' }])
    expect((await sql<{ name: string }>`select name from sqlite_master where name = 'lyteboat_sample_migration'`.execute(db)).rows).toHaveLength(1)
    expect(await db.selectFrom('sample_tasks').selectAll().execute()).toEqual([])
  })

  test('existing mode reports missing and creates nothing when there is no file', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)

    const opened = await datasource.open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'existing' })

    expect(opened).toMatchObject({ state: 'missing' })
    expect(existsSync(file)).toBe(false)
  })

  test('existing mode reports missing when the file holds only another owner\'s tables', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)
    await openSample(datasource)

    const opened = await datasource.open({ name: 'other', migrations: sampleMigrationsWithNotes, mode: 'existing' })

    expect(opened).toMatchObject({ state: 'missing' })
  })

  test('existing mode hands out the tables once another connection migrated them', async () => {
    const file = sampleFile()
    await openSample(await mountDatasource(file))
    const reader = await mountDatasource(file)

    const opened = await reader.open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'existing' })

    expect(opened).toMatchObject({ state: 'ready', version: '0001' })
  })

  test('migrate mode rolls the whole migration back when one step fails', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)
    const failing = { ...sampleMigrations, '0002': { up: async () => { throw new Error('step two failed') } } }

    await expect(datasource.open({ name: SAMPLE_OWNER, migrations: failing, mode: 'migrate' })).rejects.toThrow('step two failed')

    expect(await datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'existing' })).toMatchObject({ state: 'missing' })
  })

  test('migrate mode waits and then opens when another connection has the database to itself for a moment, as a process switching it to WAL has', async () => {
    const file = sampleFile()
    mkdirSync(dirname(file), { recursive: true })
    const other = new DatabaseSync(file)
    other.exec('create table other_rows (id integer primary key)')
    other.exec('begin exclusive')
    const datasource = await mountDatasource(file)

    const opening = datasource.open<SampleTables>({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'migrate' })
    await sleep(120)
    other.exec('commit')
    other.close()

    expect(await opening).toMatchObject({ state: 'ready', version: '0001' })
  })

  test('migrate mode refuses a database that stays out of WAL mode, as an in-memory one does', async () => {
    const datasource = await mountDatasource(':memory:')

    await expect(datasource.open({ name: SAMPLE_OWNER, migrations: sampleMigrations, mode: 'migrate' })).rejects.toThrow('cannot be switched to WAL mode (its journal mode is memory)')
  })

  test('refuses an owner name that cannot be part of a table name', async () => {
    const datasource = await mountDatasource(sampleFile())

    await expect(datasource.open({ name: 'Sample-1', migrations: sampleMigrations, mode: 'migrate' })).rejects.toThrow('cannot name an owner')
  })
})

describe('datasourceSql.upsert', () => {
  test('inserts a row, then updates only the named columns of the row with the same key', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)

    const first = await datasource.upsert(db, { table: 'sample_tasks', row: { id: 1, status: 'queued', taken_by: null, takes: 0 }, key: ['id'], update: ['status'] })
    const second = await datasource.upsert(db, { table: 'sample_tasks', row: { id: 1, status: 'taken', taken_by: 'someone', takes: 9 }, key: ['id'], update: ['status'] })

    expect([first, second]).toEqual([true, false])
    expect(await db.selectFrom('sample_tasks').selectAll().execute()).toEqual([{ id: 1, status: 'taken', taken_by: null, takes: 0 }])
  })

  test('leaves the existing row as it is when no column is to be updated', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)
    await datasource.upsert(db, { table: 'sample_tasks', row: { id: 1, status: 'queued', taken_by: null, takes: 0 }, key: ['id'], update: [] })

    const inserted = await datasource.upsert(db, { table: 'sample_tasks', row: { id: 1, status: 'taken', taken_by: null, takes: 5 }, key: ['id'], update: [] })

    expect(inserted).toBe(false)
    expect(await db.selectFrom('sample_tasks').select(['status', 'takes']).execute()).toEqual([{ status: 'queued', takes: 0 }])
  })

  test('writes inside the caller\'s transaction, so a rollback takes the row back', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)

    await expect(db.transaction().execute(async (trx) => {
      await datasource.upsert(trx, { table: 'sample_tasks', row: { id: 1, status: 'queued', taken_by: null, takes: 0 }, key: ['id'], update: [] })
      throw new Error('undo')
    })).rejects.toThrow('undo')

    expect(await db.selectFrom('sample_tasks').selectAll().execute()).toEqual([])
  })
})

describe('datasourceSql.claimOne', () => {
  test('takes the first row of the candidate query and marks it, then finds none', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)
    await db.insertInto('sample_tasks').values([{ id: 2, status: 'queued', taken_by: null, takes: 0 }, { id: 1, status: 'queued', taken_by: null, takes: 0 }]).execute()
    const takeOne = () => datasource.claimOne(db, {
      candidate: async trx => trx.selectFrom('sample_tasks').select(['id']).where('status', '=', 'queued').orderBy('id'),
      mark: async (trx, task) => {
        await trx.updateTable('sample_tasks').set({ status: 'taken' }).where('id', '=', task.id).execute()
        return task.id
      },
    })

    expect([await takeOne(), await takeOne(), await takeOne()]).toEqual([1, 2, undefined])
  })

  test('answers undefined without marking when the owner has no candidate query', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)
    await db.insertInto('sample_tasks').values({ id: 1, status: 'queued', taken_by: null, takes: 0 }).execute()

    const taken = await datasource.claimOne<SampleTables, 'sample_tasks', { id: number }, number>(db, {
      candidate: async () => undefined,
      mark: async () => { throw new Error('nothing to mark') },
    })

    expect(taken).toBeUndefined()
  })
})

describe('datasourceSql transactions', () => {
  test('two transactions of one process on the same handle run one after the other', async () => {
    const datasource = await mountDatasource(sampleFile())
    const db = await openSample(datasource)
    await db.insertInto('sample_tasks').values({ id: 1, status: 'queued', taken_by: null, takes: 0 }).execute()
    const addOne = () => db.transaction().execute(async (trx) => {
      const task = await trx.selectFrom('sample_tasks').select('takes').where('id', '=', 1).executeTakeFirstOrThrow()
      await new Promise(resolve => setTimeout(resolve, 5))
      await trx.updateTable('sample_tasks').set({ takes: task.takes + 1 }).where('id', '=', 1).execute()
    })

    await Promise.all([addOne(), addOne(), addOne()])

    expect(await db.selectFrom('sample_tasks').select('takes').execute()).toEqual([{ takes: 3 }])
  })

  test('a statement fails with the wait it gave up after when another connection keeps the write lock', async () => {
    const file = sampleFile()
    const holder = await openSample(await mountDatasource(file))
    const waiting = await openSample(await mountDatasource(file, 150))
    let release = (): void => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const holding = holder.transaction().execute(() => held)

    await expect(waiting.insertInto('sample_tasks').values({ id: 1, status: 'queued', taken_by: null, takes: 0 }).execute()).rejects.toThrow('stayed locked for 150 ms')
    release()
    await holding
  })
})

describe('datasourceSql.exportDdl', () => {
  test('returns the statements of the owner\'s migrations in order without touching the database', async () => {
    const file = sampleFile()
    const datasource = await mountDatasource(file)

    const ddl = await datasource.exportDdl(SAMPLE_OWNER, sampleMigrationsWithNotes)

    expect(ddl.split('\n').filter(line => line.startsWith('--'))).toEqual(['-- sample 0001', '-- sample 0002'])
    expect(ddl).toContain('create table if not exists "sample_tasks" ("id" integer primary key, "status" varchar(16) not null, "taken_by" varchar(64), "takes" integer not null);')
    expect(ddl).toContain('create index if not exists "sample_tasks_status" on "sample_tasks" ("status");')
    expect(ddl).toContain('create table if not exists "sample_notes" ("id" integer primary key, "body" longtext not null);')
    expect(existsSync(file)).toBe(false)
  })
})
