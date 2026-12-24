/**
 * The flywheel's migrations. A released migration is never changed. Each
 * creates one table with its indexes, with `if not exists`, so an interrupted
 * run on a dialect that cannot roll DDL back picks up where it stopped. Text
 * that is a key or in an index has a declared length; long text is
 * `longtext` (SQLite reads any `…text` as text) and has no default.
 * @module @lyteboat/flywheel-store/flywheel-migrations
 */

import { sql, type Kysely } from 'kysely'
import type { DatasourceSqlMigrations } from '@lyteboat/datasource-sql'

/** The owner name the flywheel's migrations are recorded under. */
export const FLYWHEEL_TABLES_OWNER = 'flywheel'

const longText = sql`longtext`

/** The flywheel's migrations by name. */
export const flywheelMigrations: DatasourceSqlMigrations = {
  '0001': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_agents').ifNotExists()
        .addColumn('agent_id', 'varchar(64)', column => column.primaryKey())
        .addColumn('enabled', 'integer', column => column.notNull())
        .addColumn('paused', 'integer', column => column.notNull())
        .addColumn('blocked_reason', 'varchar(255)')
        .addColumn('started_at', 'bigint', column => column.notNull())
        .addColumn('scanned_to', 'bigint', column => column.notNull())
        .addColumn('time_zone', 'varchar(64)', column => column.notNull())
        .addColumn('rate_tier', 'varchar(16)', column => column.notNull())
        .addColumn('budget_day', 'varchar(10)', column => column.notNull())
        .addColumn('used_tokens', 'bigint', column => column.notNull())
        .addColumn('budget_minute', 'bigint', column => column.notNull())
        .addColumn('minute_used_tokens', 'bigint', column => column.notNull())
        .addColumn('heartbeat_at', 'bigint')
        .addColumn('worker_id', 'varchar(255)')
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .execute()
    },
  },
  '0002': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_capabilities').ifNotExists()
        .addColumn('agent_id', 'varchar(64)', column => column.notNull())
        .addColumn('capability_id', 'varchar(64)', column => column.notNull())
        .addColumn('kind', 'varchar(16)', column => column.notNull())
        .addColumn('enabled', 'integer', column => column.notNull())
        .addColumn('skill', 'varchar(255)')
        .addColumn('name', 'varchar(255)', column => column.notNull())
        .addColumn('description', longText, column => column.notNull())
        .addColumn('merged_into', 'varchar(64)')
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addPrimaryKeyConstraint('flywheel_capabilities_pk', ['agent_id', 'capability_id'])
        .execute()
    },
  },
  '0003': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_turn_evaluations').ifNotExists()
        .addColumn('id', 'varchar(64)', column => column.primaryKey())
        .addColumn('agent_id', 'varchar(64)', column => column.notNull())
        .addColumn('session_id', 'varchar(128)', column => column.notNull())
        .addColumn('turn', 'integer', column => column.notNull())
        .addColumn('user_id', 'varchar(255)')
        .addColumn('day', 'varchar(10)', column => column.notNull())
        .addColumn('asked_at', 'bigint', column => column.notNull())
        .addColumn('trace_id', 'varchar(64)')
        .addColumn('outcome', 'varchar(32)', column => column.notNull())
        .addColumn('first_turn', 'integer', column => column.notNull())
        .addColumn('capability_id', 'varchar(64)')
        .addColumn('prior_capability_id', 'varchar(64)')
        .addColumn('score_task_resolution', 'double precision')
        .addColumn('score_groundedness', 'double precision')
        .addColumn('score_skill_match', 'double precision')
        .addColumn('score_skill_compliance', 'double precision')
        .addColumn('score', 'double precision')
        .addColumn('verdict', 'varchar(16)', column => column.notNull())
        .addColumn('boundary', 'varchar(32)', column => column.notNull())
        .addColumn('verification', 'varchar(32)', column => column.notNull())
        .addColumn('attributions', 'varchar(512)', column => column.notNull())
        .addColumn('clarification', 'integer', column => column.notNull())
        .addColumn('clarification_capability_id', 'varchar(64)')
        .addColumn('clarification_resolved', 'integer')
        .addColumn('new_demand_capability_id', 'varchar(64)')
        .addColumn('context_lost', 'integer', column => column.notNull())
        .addColumn('handoff', 'varchar(255)')
        .addColumn('model', 'varchar(255)', column => column.notNull())
        .addColumn('rubric_version', 'varchar(32)', column => column.notNull())
        .addColumn('prompt_version', 'varchar(32)', column => column.notNull())
        .addColumn('revision', 'integer', column => column.notNull())
        .addColumn('evaluated_at', 'bigint', column => column.notNull())
        .addUniqueConstraint('flywheel_turn_evaluations_turn', ['agent_id', 'session_id', 'turn'])
        .execute()
      await db.schema.createIndex('flywheel_turn_evaluations_day').ifNotExists()
        .on('flywheel_turn_evaluations').columns(['agent_id', 'day', 'session_id', 'turn']).execute()
      await db.schema.createIndex('flywheel_turn_evaluations_asked').ifNotExists()
        .on('flywheel_turn_evaluations').columns(['agent_id', 'asked_at']).execute()
    },
  },
  '0004': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_turn_evidence').ifNotExists()
        .addColumn('evaluation_id', 'varchar(64)', column => column.primaryKey())
        .addColumn('evaluated_at', 'bigint', column => column.notNull())
        .addColumn('question_excerpt', longText, column => column.notNull())
        .addColumn('evaluation', longText, column => column.notNull())
        .addColumn('raw_outputs', longText, column => column.notNull())
        .addColumn('cuts', longText, column => column.notNull())
        .execute()
      await db.schema.createIndex('flywheel_turn_evidence_evaluated').ifNotExists()
        .on('flywheel_turn_evidence').column('evaluated_at').execute()
    },
  },
  '0005': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_jobs').ifNotExists()
        .addColumn('id', 'varchar(64)', column => column.primaryKey())
        .addColumn('dedupe_key', 'varchar(64)', column => column.notNull())
        .addColumn('kind', 'varchar(16)', column => column.notNull())
        .addColumn('agent_id', 'varchar(64)', column => column.notNull())
        .addColumn('batch', 'varchar(64)')
        .addColumn('day', 'varchar(10)')
        .addColumn('session_id', 'varchar(128)')
        .addColumn('turn', 'integer')
        .addColumn('review_id', 'varchar(64)')
        .addColumn('report_revision', 'integer')
        .addColumn('status', 'varchar(16)', column => column.notNull())
        .addColumn('priority', 'integer', column => column.notNull())
        .addColumn('worker_id', 'varchar(255)')
        .addColumn('lease_until', 'bigint')
        .addColumn('fence', 'bigint', column => column.notNull())
        .addColumn('attempts', 'integer', column => column.notNull())
        .addColumn('run_after', 'bigint', column => column.notNull())
        .addColumn('reserved_tokens', 'bigint', column => column.notNull())
        .addColumn('used_tokens', 'bigint', column => column.notNull())
        .addColumn('duration_ms', 'bigint')
        .addColumn('error_code', 'varchar(64)')
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('ended_at', 'bigint')
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addUniqueConstraint('flywheel_jobs_dedupe', ['dedupe_key'])
        .execute()
      await db.schema.createIndex('flywheel_jobs_runnable').ifNotExists()
        .on('flywheel_jobs').columns(['status', 'priority', 'run_after']).execute()
      await db.schema.createIndex('flywheel_jobs_agent').ifNotExists()
        .on('flywheel_jobs').columns(['agent_id', 'created_at']).execute()
    },
  },
}
