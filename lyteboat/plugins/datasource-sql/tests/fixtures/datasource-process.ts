/**
 * One process sharing a database with others, for the datasource's
 * multi-process tests. It mounts the datasource on a bare context, does what
 * its first argument says at the agreed start time, and prints one JSON line.
 *
 *   open <file> <startAt> <sample|sample-with-notes>   migrate, then list the tables
 *   claim <file> <startAt>                             take tasks one at a time until none is left
 *   hold <file> <holdMs>                               take the write lock, print "held", keep it
 *   read-only <file> 0                                 migrate, take the file's write permission away, open again
 */
import { chmodSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import { sql } from 'kysely'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import { SAMPLE_OWNER, sampleMigrations, sampleMigrationsWithNotes, type SampleTables } from './sample-migrations.ts'

const [action, file, timing, variant] = process.argv.slice(2)
if (action === undefined || file === undefined || timing === undefined) throw new Error('usage: datasource-process <open|claim|hold> <file> <startAt|holdMs> [variant]')

const ctx = new Context()
await ctx.plugin(DatasourceSqlService, { file })
const migrations = variant === 'sample-with-notes' ? sampleMigrationsWithNotes : sampleMigrations
const print = (line: unknown): void => { process.stdout.write(`${JSON.stringify(line)}\n`) }

if (action === 'read-only') {
  // File permissions do not bind root, which containers often run as; the rest of this process runs as nobody.
  if (process.getuid?.() === 0) process.setuid?.(65534)
  await ctx.datasourceSql.open({ name: SAMPLE_OWNER, migrations, mode: 'migrate' })
  await ctx.fiber.dispose()
  chmodSync(file, 0o444)
  const later = new Context()
  await later.plugin(DatasourceSqlService, { file })
  const existing = await later.datasourceSql.open({ name: SAMPLE_OWNER, migrations, mode: 'existing' })
  const migrating = await later.datasourceSql.open({ name: SAMPLE_OWNER, migrations, mode: 'migrate' }).then(() => 'opened', (error: unknown) => String(error))
  print({ existing: existing.state, migrating })
  await later.fiber.dispose()
} else if (action === 'hold') {
  const opened = await ctx.datasourceSql.open<SampleTables>({ name: SAMPLE_OWNER, migrations, mode: 'existing' })
  if (opened.state !== 'ready') throw new Error(`not ready: ${opened.state}`)
  await opened.db.transaction().execute(async () => {
    print('held')
    await sleep(Number(timing))
  })
} else {
  await sleep(Math.max(0, Number(timing) - Date.now()))
  const opened = await ctx.datasourceSql.open<SampleTables>({ name: SAMPLE_OWNER, migrations, mode: action === 'open' ? 'migrate' : 'existing' })
  if (opened.state !== 'ready') throw new Error(`not ready: ${opened.state}`)
  const { db } = opened
  if (action === 'open') {
    const tables = await sql<{ name: string }>`select name from sqlite_master where type = 'table' and name like 'sample_%' order by name`.execute(db)
    print({ version: opened.version, tables: tables.rows.map(row => row.name) })
  } else {
    const taken: number[] = []
    for (;;) {
      const id = await ctx.datasourceSql.claimOne(db, {
        candidate: async trx => trx.selectFrom('sample_tasks').select(['id', 'takes']).where('status', '=', 'queued').orderBy('id'),
        mark: async (trx, task) => {
          await trx.updateTable('sample_tasks').set({ status: 'taken', taken_by: String(process.pid), takes: task.takes + 1 }).where('id', '=', task.id).execute()
          return task.id
        },
      })
      if (id === undefined) break
      taken.push(id)
    }
    print({ taken })
  }
}
await ctx.fiber.dispose()
