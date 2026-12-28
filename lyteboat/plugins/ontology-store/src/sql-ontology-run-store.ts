/**
 * The run log on SQL: `ontology_runs`, `ontology_run_paths`, and the ledger's
 * status of each execution. How runs merge into executions is written once,
 * in {@link mergedOntologyExecutions}; the counts and the recent listing both
 * read it. The merge picks an execution's last run by the greatest
 * `created_at || <column>` string, joined with SQLite's `||`.
 * @module @lyteboat/ontology-store/sql-ontology-run-store
 */

import { sql, type Kysely, type RawBuilder } from 'kysely'
import type { OntologyRunEntry, OntologyRunExecutionCount, OntologyRunPathEntry, OntologyRunRecentEntry, OntologyRunRecentQuery, OntologyRunSource, OntologyRunStore } from '@lyteboat/contracts/ontology'
import type { DatasourceSql } from '@lyteboat/datasource-sql'
import type { OntologyRunPathsTable, OntologyRunsTable, OntologyTables } from './ontology-tables.ts'

// Epoch milliseconds are 13 decimal digits until the year 2286, so as strings they order as the times do.
const TIMESTAMP_DIGITS = 13
const PATH_KEY_LENGTH = 32
/** How many runs a listing of recent executions reads at a time while it looks for the runs that stand for one. */
const ONTOLOGY_RECENT_PAGE_ROWS = 200
const QUERY_SOURCES: readonly OntologyRunSource[] = ['query', 'code']

function ontologyRunEntryOf(row: OntologyRunsTable): OntologyRunEntry {
  return {
    agentId: row.agent_id,
    runId: row.run_id,
    source: row.source,
    event: row.event,
    executionId: row.execution_id,
    applied: row.applied !== 0,
    domain: row.domain,
    subjectId: row.subject_id,
    attemptKey: row.attempt_key,
    pathKey: row.path_key,
    reasonsJson: row.reasons_json,
    graphVersion: row.graph_version,
    sessionId: row.session_id,
    createdAt: Number(row.created_at),
  }
}

function ontologyRunPathEntryOf(row: OntologyRunPathsTable): OntologyRunPathEntry {
  return { pathKey: row.path_key, domain: row.domain, entryId: row.entry_id, checkOutcome: row.check_outcome, stoppedAt: row.stopped_at, stepsJson: row.steps_json }
}

/** @returns `and <column> in (<values>)`; no dialect agrees on an empty `in ()`, and no value matches none. */
function andOntologyRunIn(column: 'agent_id' | 'execution_id' | 'attempt_key', values: ReadonlySet<string>): RawBuilder<unknown> {
  return values.size === 0 ? sql`and 0 = 1` : sql`and ${sql.ref(`r.${column}`)} in (${sql.join([...values])})`
}

/** Which runs a merge reads. */
interface MergedOntologyExecutionsScope {
  domain: string
  since: number
  /** The column of the run that stands for an execution, carried out of the merge behind its time. */
  representative: 'path_key' | 'run_id'
  /** Conditions on the runs (alias `r`) submitted executions are merged from, and on those unsubmitted ones are, each starting with `and`. */
  submittedScope: readonly RawBuilder<unknown>[]
  attemptScope: readonly RawBuilder<unknown>[]
}

/**
 * Runs merged into executions, one row each: the ledger's status now and
 * `last`, the time and the representative column of the run that stands for
 * the execution.
 *
 * - A submitted execution is one ledger id. The run that stands for it is the
 *   last one that checked and changed the ledger, or its last run when there
 *   is none. It belongs to the time the ledger says it was submitted. When
 *   its ledger row is gone its status is null.
 * - Never submitted and not passed: one `attempt_key` with one outcome,
 *   stopped at one place, is one execution; its status is `''`.
 * - Passed and nothing after: an `attempt_key` whose every run, in the window
 *   or not, passed without a submit is one execution.
 * @param scope - the domain, the window, and which runs.
 * @returns the select, without parentheses.
 */
function mergedOntologyExecutions(scope: MergedOntologyExecutionsScope): RawBuilder<unknown> {
  const stamped = sql`cast(r.created_at as varchar(${sql.lit(TIMESTAMP_DIGITS)})) || ${sql.ref(`r.${scope.representative}`)}`
  const runsWithPaths = sql`ontology_runs r join ontology_run_paths p on p.path_key = r.path_key`
  const ofDomain = sql`r.domain = ${scope.domain} and r.source = 'execute'`
  const submittedOrNotPassed = sql`(r.execution_id <> '' or p.check_outcome <> 'passed')`
  const submittedScope = sql.join(scope.submittedScope, sql` `)
  const attemptScope = sql.join(scope.attemptScope, sql` `)
  return sql`
    select ledger.status as status, submitted.last as last
    from (
      select r.agent_id, r.execution_id, coalesce(max(case when r.applied = 1 and p.check_outcome <> '' then ${stamped} end), max(${stamped})) as last
      from ${runsWithPaths}
      where ${ofDomain} and r.execution_id <> '' ${submittedScope}
      group by r.agent_id, r.execution_id
    ) submitted
    left join ontology_executions ledger on ledger.agent_id = submitted.agent_id and ledger.execution_id = submitted.execution_id
    where ledger.created_at >= ${scope.since} or ledger.created_at is null
    union all
    select '' as status, max(${stamped}) as last
    from ${runsWithPaths}
    where ${ofDomain} and r.execution_id = '' and p.check_outcome <> 'passed' ${attemptScope}
    group by r.agent_id, r.attempt_key, p.check_outcome, p.stopped_at
    union all
    select '' as status, only_passed.last as last
    from (
      select r.agent_id, r.attempt_key, max(${stamped}) as last
      from ${runsWithPaths}
      where ${ofDomain} ${attemptScope}
      group by r.agent_id, r.attempt_key
      having max(case when ${submittedOrNotPassed} then 1 else 0 end) = 0
    ) only_passed
    where not exists (
      select 1 from ${runsWithPaths}
      where r.agent_id = only_passed.agent_id and r.attempt_key = only_passed.attempt_key and ${submittedOrNotPassed}
    )`
}

/** The run log. Reads cover every agent: a page looks at a whole domain. */
export class SqlOntologyRunStore implements OntologyRunStore {
  /**
   * @param db - the handle on the ontology's tables.
   * @param datasource - the SQL datasource, for its insert-or-keep.
   * @param recentPageRows - how many runs a listing of recent executions reads at a time.
   */
  constructor(private readonly db: Kysely<OntologyTables>, private readonly datasource: DatasourceSql, private readonly recentPageRows = ONTOLOGY_RECENT_PAGE_ROWS) {}

  appendRun(run: OntologyRunEntry, path: OntologyRunPathEntry): Promise<void> {
    return this.db.transaction().execute(async (trx) => {
      await this.datasource.upsert(trx, {
        table: 'ontology_run_paths',
        row: { path_key: path.pathKey, domain: path.domain, entry_id: path.entryId, check_outcome: path.checkOutcome, stopped_at: path.stoppedAt, steps_json: path.stepsJson },
        key: ['path_key'],
        update: [],
      })
      await trx.insertInto('ontology_runs').values({
        agent_id: run.agentId,
        run_id: run.runId,
        source: run.source,
        event: run.event,
        execution_id: run.executionId,
        applied: run.applied ? 1 : 0,
        domain: run.domain,
        subject_id: run.subjectId,
        attempt_key: run.attemptKey,
        path_key: run.pathKey,
        reasons_json: run.reasonsJson,
        graph_version: run.graphVersion,
        session_id: run.sessionId,
        created_at: run.createdAt,
      }).execute()
    })
  }

  async listPaths(domain: string): Promise<OntologyRunPathEntry[]> {
    const rows = await this.db.selectFrom('ontology_run_paths').selectAll().where('domain', '=', domain).execute()
    return rows.map(ontologyRunPathEntryOf)
  }

  async countExecutions(domain: string, since: number): Promise<OntologyRunExecutionCount[]> {
    const inWindow = [sql`and r.created_at >= ${since}`]
    const merged = mergedOntologyExecutions({ domain, since, representative: 'path_key', submittedScope: inWindow, attemptScope: inWindow })
    const pathKey = sql`substr(merged.last, ${sql.lit(TIMESTAMP_DIGITS + 1)}, ${sql.lit(PATH_KEY_LENGTH)})`
    const counted = await sql<{ status: string | null; path_key: string; count: number }>`
      select merged.status as status, ${pathKey} as path_key, count(*) as count
      from (${merged}) merged
      group by merged.status, ${pathKey}`.execute(this.db)
    return counted.rows.map(row => ({ status: row.status, pathKey: row.path_key, count: Number(row.count) }))
  }

  async countQueries(domain: string, since: number): Promise<Readonly<Record<string, number>>> {
    const rows = await this.db.selectFrom('ontology_runs')
      .select(({ fn }) => ['path_key', fn.countAll<number>().as('count')])
      .where('domain', '=', domain).where('source', 'in', QUERY_SOURCES).where('created_at', '>=', since)
      .groupBy('path_key')
      .execute()
    return Object.fromEntries(rows.map(row => [row.path_key, Number(row.count)]))
  }

  async listRecentExecutions(recentQuery: OntologyRunRecentQuery): Promise<OntologyRunRecentEntry[]> {
    const { statuses, limit } = recentQuery
    if (recentQuery.pathKeys.length === 0 || statuses?.length === 0) return []
    const candidates = this.recentRuns(recentQuery, ['execute']).$if(statuses !== undefined, runs => runs
      .innerJoin('ontology_executions as ledger', join => join.onRef('ledger.agent_id', '=', 'r.agent_id').onRef('ledger.execution_id', '=', 'r.execution_id'))
      .where('ledger.status', 'in', statuses ?? []))
    const found: { run: OntologyRunsTable; status: string | null }[] = []
    let oldest: OntologyRunsTable | undefined
    while (found.length < limit) {
      // Only the run that stands for an execution counts: one that took this route and later ended elsewhere is passed over.
      const before = oldest
      const page = await (before === undefined
        ? candidates
        : candidates.where(({ eb, or, and }) => or([eb('r.created_at', '<', before.created_at), and([eb('r.created_at', '=', before.created_at), eb('r.run_id', '<', before.run_id)])]))
      ).limit(this.recentPageRows).execute()
      oldest = page.at(-1)
      if (oldest === undefined) break
      const statusByRunId = await this.representativeStatuses(recentQuery, page)
      for (const run of page) {
        const status = statusByRunId.get(run.run_id)
        if (status !== undefined) found.push({ run, status })
      }
    }
    const listed = found.slice(0, limit)
    if (listed.length === 0) return []
    const ledgerRows = await this.db.selectFrom('ontology_executions').select(['agent_id', 'execution_id', 'error'])
      .where('agent_id', 'in', [...new Set(listed.map(({ run }) => run.agent_id))])
      .where('execution_id', 'in', [...new Set(listed.map(({ run }) => run.execution_id))])
      .execute()
    const errors = new Map(ledgerRows.map(row => [`${row.agent_id}\0${row.execution_id}`, row.error]))
    return listed.map(({ run, status }) => ({ run: ontologyRunEntryOf(run), status, error: errors.get(`${run.agent_id}\0${run.execution_id}`) ?? '' }))
  }

  async listRecentQueries(recentQuery: Omit<OntologyRunRecentQuery, 'statuses'>): Promise<OntologyRunRecentEntry[]> {
    if (recentQuery.pathKeys.length === 0) return []
    const rows = await this.recentRuns(recentQuery, QUERY_SOURCES).limit(recentQuery.limit).execute()
    return rows.map(row => ({ run: ontologyRunEntryOf(row), status: '', error: '' }))
  }

  deleteRunsBefore(cutoff: number, limit: number): Promise<number> {
    return this.db.transaction().execute(async (trx) => {
      // Find the millisecond this batch ends at, then delete by time: MySQL takes no `limit` in a subquery.
      const batchEnd = await trx.selectFrom('ontology_runs').select('created_at').where('created_at', '<', cutoff).orderBy('created_at').offset(limit - 1).limit(1).executeTakeFirst()
      const deleted = await (batchEnd === undefined
        ? trx.deleteFrom('ontology_runs').where('created_at', '<', cutoff)
        : trx.deleteFrom('ontology_runs').where('created_at', '<=', batchEnd.created_at)
      ).executeTakeFirst()
      return Number(deleted.numDeletedRows)
    })
  }

  /** The runs of these sources on these paths since `since`, newest first. */
  private recentRuns(recentQuery: Omit<OntologyRunRecentQuery, 'statuses' | 'limit'>, sources: readonly OntologyRunSource[]) {
    return this.db.selectFrom('ontology_runs as r').selectAll('r')
      .where('r.domain', '=', recentQuery.domain).where('r.source', 'in', sources).where('r.created_at', '>=', recentQuery.since).where('r.path_key', 'in', recentQuery.pathKeys)
      .orderBy('r.created_at', 'desc').orderBy('r.run_id', 'desc')
  }

  /** The executions these runs belong to: the id of the run that stands for each, to the ledger's status now. */
  private async representativeStatuses(recentQuery: Pick<OntologyRunRecentQuery, 'domain' | 'since'>, page: readonly OntologyRunsTable[]): Promise<Map<string, string | null>> {
    const ofTheseAgents = andOntologyRunIn('agent_id', new Set(page.map(run => run.agent_id)))
    const merged = mergedOntologyExecutions({
      domain: recentQuery.domain,
      since: recentQuery.since,
      representative: 'run_id',
      submittedScope: [ofTheseAgents, andOntologyRunIn('execution_id', new Set(page.flatMap(run => run.execution_id === '' ? [] : [run.execution_id])))],
      attemptScope: [ofTheseAgents, andOntologyRunIn('attempt_key', new Set(page.flatMap(run => run.execution_id === '' ? [run.attempt_key] : [])))],
    })
    const representatives = await sql<{ run_id: string; status: string | null }>`
      select substr(merged.last, ${sql.lit(TIMESTAMP_DIGITS + 1)}) as run_id, merged.status as status
      from (${merged}) merged`.execute(this.db)
    return new Map(representatives.rows.map(row => [row.run_id, row.status]))
  }
}
