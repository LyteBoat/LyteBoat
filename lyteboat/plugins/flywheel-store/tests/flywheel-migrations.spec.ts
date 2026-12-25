/**
 * The flywheel's migrations as the statements a dialect is handed: one
 * `create table` per migration, with the table's indexes inside it.
 */
import { describe, expect, test } from 'vitest'
import { DummyDriver, Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler } from 'kysely'
import { flywheelMigrations } from '../src/flywheel-migrations.ts'
import { flywheelDatabaseFile, mountFlywheelStore } from './fixtures/flywheel-store-host.ts'

/** @returns the statements the migrations run, in order, as Kysely compiles them for MySQL; nothing is executed. */
async function mysqlStatements(): Promise<string[]> {
  const statements: string[] = []
  const compiling = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new MysqlAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: db => new MysqlIntrospector(db),
      createQueryCompiler: () => new MysqlQueryCompiler(),
    },
    log: (event) => { statements.push(event.query.sql) },
  })
  for (const name of Object.keys(flywheelMigrations).sort()) await flywheelMigrations[name]?.up(compiling)
  return statements
}

const INDEXES_BY_TABLE = {
  flywheel_agents: [],
  flywheel_capabilities: [],
  flywheel_turn_evaluations: [
    'constraint `flywheel_turn_evaluations_turn` unique (`agent_id`, `session_id`, `turn`)',
    'constraint `flywheel_turn_evaluations_day` unique (`agent_id`, `day`, `session_id`, `turn`)',
    'constraint `flywheel_turn_evaluations_asked` unique (`agent_id`, `asked_at`, `session_id`, `turn`)',
  ],
  flywheel_turn_evidence: ['constraint `flywheel_turn_evidence_evaluated` unique (`evaluated_at`, `evaluation_id`)'],
  flywheel_jobs: [
    'constraint `flywheel_jobs_dedupe` unique (`dedupe_key`)',
    'constraint `flywheel_jobs_runnable` unique (`status`, `priority`, `run_after`, `id`)',
    'constraint `flywheel_jobs_agent` unique (`agent_id`, `created_at`, `id`)',
  ],
  flywheel_daily_reports: [],
}

describe('the flywheel\'s migrations on MySQL', () => {
  test('each migration is one create table if not exists statement, and none is a create index', async () => {
    const statements = await mysqlStatements()

    expect(statements.map(statement => statement.slice(0, statement.indexOf('(')).trim())).toEqual(
      Object.keys(INDEXES_BY_TABLE).map(table => `create table if not exists \`${table}\``),
    )
    expect(statements.filter(statement => statement.startsWith('create index') || statement.startsWith('create unique index'))).toEqual([])
  })

  test.each(Object.entries(INDEXES_BY_TABLE))('the statement of %s carries the table\'s indexes as unique constraints', async (table, indexes) => {
    const statement = (await mysqlStatements()).find(candidate => candidate.startsWith(`create table if not exists \`${table}\``))

    for (const index of indexes) expect(statement).toContain(index)
    expect(statement?.match(/constraint `\w+` unique/gu) ?? []).toHaveLength(indexes.length)
  })

  test('declares the ids a caller of the service chooses with 255 characters', async () => {
    const evaluations = (await mysqlStatements()).find(statement => statement.startsWith('create table if not exists `flywheel_turn_evaluations`'))

    expect(evaluations).toContain('`trace_id` varchar(255)')
    expect(evaluations).toContain('`user_id` varchar(255)')
  })
})

describe('the flywheel\'s migrations on SQLite', () => {
  test('the exported DDL builds every index inside its table\'s statement too', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const ddl = await ctx.flywheelStore.exportDdl()

    expect(ddl).not.toMatch(/create (unique )?index/u)
    expect(ddl).toContain('constraint "flywheel_jobs_runnable" unique ("status", "priority", "run_after", "id")')
  })
})
