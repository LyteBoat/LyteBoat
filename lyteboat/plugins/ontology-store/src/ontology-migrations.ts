/**
 * The ontology's migrations. A released migration is never changed. Each is
 * one `create table if not exists` statement, so an interrupted run on a
 * dialect that cannot roll DDL back picks up where it stopped. An index is a
 * unique constraint of that statement, since MySQL has no `create index if
 * not exists`: the indexed columns, then the primary key where they are not
 * unique by themselves.
 *
 * Long text is `longtext` (SQLite reads any `…text` as text) and has no
 * default: the writer gives the empty string. Key columns compare
 * case-sensitively, as SQLite does by default; the migrations name no
 * collation.
 * @module @lyteboat/ontology-store/ontology-migrations
 */

import { sql, type Kysely } from 'kysely'
import type { DatasourceSqlMigrations } from '@lyteboat/datasource-sql'

/** The owner name the ontology's migrations are recorded under. */
export const ONTOLOGY_TABLES_OWNER = 'ontology'

const longText = sql`longtext`
const varchar = (length: number): `varchar(${number})` => `varchar(${length})`

/** The ontology's migrations by name. */
export const ontologyMigrations: DatasourceSqlMigrations = {
  '0001': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('ontology_executions').ifNotExists()
        .addColumn('agent_id', varchar(64), column => column.notNull())
        .addColumn('execution_id', varchar(64), column => column.notNull())
        .addColumn('request_key', varchar(128), column => column.notNull())
        .addColumn('fingerprint', varchar(64), column => column.notNull())
        .addColumn('action_id', varchar(255), column => column.notNull())
        .addColumn('subject_id', varchar(255), column => column.notNull())
        .addColumn('params_json', longText, column => column.notNull())
        .addColumn('status', varchar(32), column => column.notNull())
        .addColumn('facts_digest', varchar(64), column => column.notNull())
        .addColumn('graph_version', varchar(64), column => column.notNull())
        .addColumn('session_id', varchar(128), column => column.notNull())
        .addColumn('user_id', varchar(255), column => column.notNull())
        .addColumn('receipt_json', longText, column => column.notNull())
        .addColumn('error', longText, column => column.notNull())
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addPrimaryKeyConstraint('ontology_executions_pk', ['agent_id', 'execution_id'])
        // The request key's uniqueness is what stops a repeated submit.
        .addUniqueConstraint('ontology_executions_request_key', ['agent_id', 'request_key'])
        .addUniqueConstraint('ontology_executions_fingerprint', ['agent_id', 'fingerprint', 'execution_id'])
        .execute()
    },
  },
  '0002': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('ontology_run_paths').ifNotExists()
        .addColumn('path_key', varchar(32), column => column.primaryKey())
        .addColumn('domain', varchar(64), column => column.notNull())
        .addColumn('entry_id', varchar(255), column => column.notNull())
        .addColumn('check_outcome', varchar(16), column => column.notNull())
        .addColumn('stopped_at', varchar(255), column => column.notNull())
        .addColumn('steps_json', longText, column => column.notNull())
        .addUniqueConstraint('ontology_run_paths_domain', ['domain', 'path_key'])
        .execute()
    },
  },
  '0003': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('ontology_runs').ifNotExists()
        .addColumn('agent_id', varchar(64), column => column.notNull())
        .addColumn('run_id', varchar(64), column => column.notNull())
        .addColumn('source', varchar(16), column => column.notNull())
        .addColumn('event', varchar(16), column => column.notNull())
        .addColumn('execution_id', varchar(64), column => column.notNull())
        .addColumn('applied', 'integer', column => column.notNull())
        .addColumn('domain', varchar(64), column => column.notNull())
        .addColumn('subject_id', varchar(255), column => column.notNull())
        .addColumn('attempt_key', varchar(32), column => column.notNull())
        .addColumn('path_key', varchar(32), column => column.notNull())
        .addColumn('reasons_json', longText, column => column.notNull())
        .addColumn('graph_version', varchar(64), column => column.notNull())
        .addColumn('session_id', varchar(128), column => column.notNull())
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addPrimaryKeyConstraint('ontology_runs_pk', ['agent_id', 'run_id'])
        // Holds every column the counts read, so counting never visits the table.
        .addUniqueConstraint('ontology_runs_tally', ['domain', 'source', 'created_at', 'agent_id', 'attempt_key', 'execution_id', 'applied', 'path_key', 'run_id'])
        .addUniqueConstraint('ontology_runs_attempt', ['agent_id', 'attempt_key', 'execution_id', 'path_key', 'run_id'])
        .addUniqueConstraint('ontology_runs_execution', ['agent_id', 'execution_id', 'run_id'])
        .addUniqueConstraint('ontology_runs_created_at', ['created_at', 'agent_id', 'run_id'])
        .execute()
    },
  },
}
