/**
 * The flywheel's migrations as the statements a dialect is handed: one
 * `create table` per migration, with the table's indexes inside it.
 */
import { describe, expect, test } from 'vitest'
import { DummyDriver, Kysely, MysqlAdapter, MysqlIntrospector, MysqlQueryCompiler } from 'kysely'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { FLYWHEEL_TABLES_OWNER, flywheelMigrations } from '../src/flywheel-migrations.ts'
import { MORNING, flywheelDatabaseFile, mountFlywheelStore, sampleReviewCreation, syncHelper } from './fixtures/flywheel-store-host.ts'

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
  flywheel_reviews: ['constraint `flywheel_reviews_agent` unique (`agent_id`, `created_at`, `id`)'],
  flywheel_issues: [
    'constraint `flywheel_issues_turn` unique (`review_id`, `session_id`, `turn`)',
    'constraint `flywheel_issues_session` unique (`agent_id`, `session_id`, `turn`, `id`)',
    'constraint `flywheel_issues_status` unique (`agent_id`, `status`, `asked_at`, `id`)',
  ],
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

describe('the reviews and issues tables', () => {
  test('a database an earlier build left at 0006 is brought to 0008 by a process that migrates, and takes a review', async () => {
    const file = flywheelDatabaseFile()
    const earlierBuild = await createLyteboatUnitHost(new MockAdapter([]))
    await earlierBuild.plugin(DatasourceSqlService, { file })
    const upTo0006 = Object.fromEntries(Object.entries(flywheelMigrations).filter(([name]) => name <= '0006'))
    const earlier = await earlierBuild.datasourceSql.open({ name: FLYWHEEL_TABLES_OWNER, migrations: upTo0006, mode: 'migrate' })

    const ctx = await mountFlywheelStore(file)
    await syncHelper(ctx)
    const created = await ctx.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    expect(earlier).toMatchObject({ state: 'ready', version: '0006' })
    expect(ctx.flywheelStore.availability()).toMatchObject({ available: true, schemaVersion: '0008' })
    expect(created).toMatchObject({ review: { status: 'running' }, turns: [{ turn: 1, judgeStatus: 'pending' }] })
  })

  test('the exported DDL lists both tables with their indexes', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const ddl = await ctx.flywheelStore.exportDdl()

    expect(ddl).toContain('create table if not exists "flywheel_reviews"')
    expect(ddl).toContain('create table if not exists "flywheel_issues"')
    expect(ddl).toContain('constraint "flywheel_issues_turn" unique ("review_id", "session_id", "turn")')
  })

  test('a database this build made reopens at 0008 in a process that does not migrate, with its review and its turn', async () => {
    const file = flywheelDatabaseFile()
    const scoring = await mountFlywheelStore(file)
    await syncHelper(scoring)
    const { review, turns } = await scoring.flywheelStoreReviews.create(sampleReviewCreation([1]), MORNING)

    const reader = await mountFlywheelStore(file, { migrate: false })
    const again = await mountFlywheelStore(file)

    expect(reader.flywheelStore.availability()).toMatchObject({ available: true, schemaVersion: '0008' })
    expect(again.flywheelStore.availability()).toMatchObject({ available: true, schemaVersion: '0008' })
    expect(await reader.flywheelStoreReviews.read('helper', review.id)).toMatchObject({ review: { id: review.id, status: 'running', summary: { turns: 1 } } })
    expect(await reader.flywheelStoreIssues.read('helper', turns[0]?.id ?? '')).toEqual(turns[0])
  })
})
