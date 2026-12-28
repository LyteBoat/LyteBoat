/**
 * The flywheel's migrations. A released migration is never changed. Each is
 * one `create table if not exists` statement, so an interrupted run on a
 * dialect that cannot roll DDL back picks up where it stopped. An index is a
 * unique constraint of that statement, since MySQL has no `create index if
 * not exists`: the indexed columns, then the primary key where they are not
 * unique by themselves.
 *
 * Short text has a declared length ({@link FLYWHEEL_COLUMN_LENGTHS}); long
 * text is `longtext` (SQLite reads any `…text` as text) and has no default.
 * Key columns compare case-sensitively: two ids that differ only in case are
 * two rows. SQLite compares so by default. MySQL does not, so a MySQL
 * database must be created with a case-sensitive default collation, and
 * verifying that when it opens is the MySQL datasource's part; the
 * migrations name no collation.
 * @module @lyteboat/flywheel-store/flywheel-migrations
 */

import { sql, type Kysely } from 'kysely'
import type { DatasourceSqlMigrations } from '@lyteboat/datasource-sql'
import { FLYWHEEL_COLUMN_LENGTHS } from './flywheel-column-lengths.ts'

/** The owner name the flywheel's migrations are recorded under. */
export const FLYWHEEL_TABLES_OWNER = 'flywheel'

const longText = sql`longtext`
const varchar = (length: number): `varchar(${number})` => `varchar(${length})`
const {
  flywheel_agents: agents, flywheel_capabilities: capabilities, flywheel_turn_evaluations: evaluations, flywheel_turn_evidence: evidence,
  flywheel_jobs: jobs, flywheel_daily_reports: reports, flywheel_reviews: reviews, flywheel_issues: issues,
} = FLYWHEEL_COLUMN_LENGTHS

/** The flywheel's migrations by name. */
export const flywheelMigrations: DatasourceSqlMigrations = {
  '0001': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_agents').ifNotExists()
        .addColumn('agent_id', varchar(agents.agent_id), column => column.primaryKey())
        .addColumn('enabled', 'integer', column => column.notNull())
        .addColumn('paused', 'integer', column => column.notNull())
        .addColumn('blocked_reason', varchar(agents.blocked_reason))
        .addColumn('started_at', 'bigint', column => column.notNull())
        .addColumn('scanned_to', 'bigint', column => column.notNull())
        .addColumn('time_zone', varchar(agents.time_zone), column => column.notNull())
        .addColumn('rate_tier', varchar(agents.rate_tier), column => column.notNull())
        .addColumn('budget_day', varchar(agents.budget_day), column => column.notNull())
        .addColumn('used_tokens', 'bigint', column => column.notNull())
        .addColumn('budget_minute', 'bigint', column => column.notNull())
        .addColumn('minute_used_tokens', 'bigint', column => column.notNull())
        .addColumn('heartbeat_at', 'bigint')
        .addColumn('worker_id', varchar(agents.worker_id))
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .execute()
    },
  },
  '0002': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_capabilities').ifNotExists()
        .addColumn('agent_id', varchar(capabilities.agent_id), column => column.notNull())
        .addColumn('capability_id', varchar(capabilities.capability_id), column => column.notNull())
        .addColumn('kind', varchar(capabilities.kind), column => column.notNull())
        .addColumn('enabled', 'integer', column => column.notNull())
        .addColumn('skill', varchar(capabilities.skill))
        .addColumn('name', varchar(capabilities.name), column => column.notNull())
        .addColumn('description', longText, column => column.notNull())
        .addColumn('merged_into', varchar(capabilities.merged_into))
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addPrimaryKeyConstraint('flywheel_capabilities_pk', ['agent_id', 'capability_id'])
        .execute()
    },
  },
  '0003': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_turn_evaluations').ifNotExists()
        .addColumn('id', varchar(evaluations.id), column => column.primaryKey())
        .addColumn('agent_id', varchar(evaluations.agent_id), column => column.notNull())
        .addColumn('session_id', varchar(evaluations.session_id), column => column.notNull())
        .addColumn('turn', 'integer', column => column.notNull())
        .addColumn('user_id', varchar(evaluations.user_id))
        .addColumn('day', varchar(evaluations.day), column => column.notNull())
        .addColumn('asked_at', 'bigint', column => column.notNull())
        .addColumn('trace_id', varchar(evaluations.trace_id))
        .addColumn('outcome', varchar(evaluations.outcome), column => column.notNull())
        .addColumn('first_turn', 'integer', column => column.notNull())
        .addColumn('capability_id', varchar(evaluations.capability_id))
        .addColumn('prior_capability_id', varchar(evaluations.prior_capability_id))
        .addColumn('score_task_resolution', 'double precision')
        .addColumn('score_groundedness', 'double precision')
        .addColumn('score_skill_match', 'double precision')
        .addColumn('score_skill_compliance', 'double precision')
        .addColumn('score', 'double precision')
        .addColumn('verdict', varchar(evaluations.verdict), column => column.notNull())
        .addColumn('boundary', varchar(evaluations.boundary), column => column.notNull())
        .addColumn('verification', varchar(evaluations.verification), column => column.notNull())
        .addColumn('attributions', varchar(evaluations.attributions), column => column.notNull())
        .addColumn('clarification', 'integer', column => column.notNull())
        .addColumn('clarification_capability_id', varchar(evaluations.clarification_capability_id))
        .addColumn('clarification_resolved', 'integer')
        .addColumn('new_demand_capability_id', varchar(evaluations.new_demand_capability_id))
        .addColumn('context_lost', 'integer', column => column.notNull())
        .addColumn('handoff', varchar(evaluations.handoff))
        .addColumn('model', varchar(evaluations.model), column => column.notNull())
        .addColumn('rubric_version', varchar(evaluations.rubric_version), column => column.notNull())
        .addColumn('prompt_version', varchar(evaluations.prompt_version), column => column.notNull())
        .addColumn('revision', 'integer', column => column.notNull())
        .addColumn('evaluated_at', 'bigint', column => column.notNull())
        .addUniqueConstraint('flywheel_turn_evaluations_turn', ['agent_id', 'session_id', 'turn'])
        .addUniqueConstraint('flywheel_turn_evaluations_day', ['agent_id', 'day', 'session_id', 'turn'])
        .addUniqueConstraint('flywheel_turn_evaluations_asked', ['agent_id', 'asked_at', 'session_id', 'turn'])
        .execute()
    },
  },
  '0004': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_turn_evidence').ifNotExists()
        .addColumn('evaluation_id', varchar(evidence.evaluation_id), column => column.primaryKey())
        .addColumn('evaluated_at', 'bigint', column => column.notNull())
        .addColumn('question_excerpt', longText, column => column.notNull())
        .addColumn('evaluation', longText, column => column.notNull())
        .addColumn('raw_outputs', longText, column => column.notNull())
        .addColumn('cuts', longText, column => column.notNull())
        .addUniqueConstraint('flywheel_turn_evidence_evaluated', ['evaluated_at', 'evaluation_id'])
        .execute()
    },
  },
  '0005': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_jobs').ifNotExists()
        .addColumn('id', varchar(jobs.id), column => column.primaryKey())
        .addColumn('dedupe_key', varchar(jobs.dedupe_key), column => column.notNull())
        .addColumn('kind', varchar(jobs.kind), column => column.notNull())
        .addColumn('agent_id', varchar(jobs.agent_id), column => column.notNull())
        .addColumn('batch', varchar(jobs.batch))
        .addColumn('day', varchar(jobs.day))
        .addColumn('session_id', varchar(jobs.session_id))
        .addColumn('turn', 'integer')
        .addColumn('review_id', varchar(jobs.review_id))
        .addColumn('report_revision', 'integer')
        .addColumn('status', varchar(jobs.status), column => column.notNull())
        .addColumn('priority', 'integer', column => column.notNull())
        .addColumn('worker_id', varchar(jobs.worker_id))
        .addColumn('lease_until', 'bigint')
        .addColumn('fence', 'bigint', column => column.notNull())
        .addColumn('attempts', 'integer', column => column.notNull())
        .addColumn('run_after', 'bigint', column => column.notNull())
        .addColumn('reserved_tokens', 'bigint', column => column.notNull())
        .addColumn('used_tokens', 'bigint', column => column.notNull())
        .addColumn('duration_ms', 'bigint')
        .addColumn('error_code', varchar(jobs.error_code))
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('ended_at', 'bigint')
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addUniqueConstraint('flywheel_jobs_dedupe', ['dedupe_key'])
        .addUniqueConstraint('flywheel_jobs_runnable', ['status', 'priority', 'run_after', 'id'])
        .addUniqueConstraint('flywheel_jobs_agent', ['agent_id', 'created_at', 'id'])
        .execute()
    },
  },
  '0006': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_daily_reports').ifNotExists()
        .addColumn('agent_id', varchar(reports.agent_id), column => column.notNull())
        .addColumn('day', varchar(reports.day), column => column.notNull())
        .addColumn('revision', 'integer', column => column.notNull())
        .addColumn('status', varchar(reports.status), column => column.notNull())
        .addColumn('error', varchar(reports.error))
        .addColumn('error_code', varchar(reports.error_code))
        .addColumn('markdown', longText)
        .addColumn('quotes', longText)
        .addColumn('coverage', varchar(reports.coverage))
        .addColumn('model', varchar(reports.model))
        .addColumn('prompt_version', varchar(reports.prompt_version))
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('generated_at', 'bigint')
        .addPrimaryKeyConstraint('flywheel_daily_reports_pk', ['agent_id', 'day', 'revision'])
        .execute()
    },
  },
  '0007': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_reviews').ifNotExists()
        .addColumn('id', varchar(reviews.id), column => column.primaryKey())
        .addColumn('agent_id', varchar(reviews.agent_id), column => column.notNull())
        .addColumn('kind', varchar(reviews.kind), column => column.notNull())
        .addColumn('name', varchar(reviews.name), column => column.notNull())
        .addColumn('scope', longText, column => column.notNull())
        .addColumn('status', varchar(reviews.status), column => column.notNull())
        .addColumn('summary', longText)
        .addColumn('created_by', varchar(reviews.created_by), column => column.notNull())
        .addColumn('created_at', 'bigint', column => column.notNull())
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addColumn('ended_at', 'bigint')
        .addUniqueConstraint('flywheel_reviews_agent', ['agent_id', 'created_at', 'id'])
        .execute()
    },
  },
  '0008': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('flywheel_issues').ifNotExists()
        .addColumn('id', varchar(issues.id), column => column.primaryKey())
        .addColumn('review_id', varchar(issues.review_id), column => column.notNull())
        .addColumn('agent_id', varchar(issues.agent_id), column => column.notNull())
        .addColumn('session_id', varchar(issues.session_id), column => column.notNull())
        .addColumn('turn', 'integer', column => column.notNull())
        .addColumn('user_id', varchar(issues.user_id))
        .addColumn('asked_at', 'bigint', column => column.notNull())
        .addColumn('question_excerpt', longText)
        .addColumn('skill', varchar(issues.skill))
        .addColumn('judge_status', varchar(issues.judge_status), column => column.notNull())
        .addColumn('judge_error_code', varchar(issues.judge_error_code))
        .addColumn('judge_error', varchar(issues.judge_error))
        .addColumn('verdict', varchar(issues.verdict))
        .addColumn('score_task_resolution', 'integer')
        .addColumn('score_groundedness', 'integer')
        .addColumn('score_skill_match', 'integer')
        .addColumn('score_skill_compliance', 'integer')
        .addColumn('score', 'double precision')
        .addColumn('judgment', longText)
        .addColumn('next_turn_signal', varchar(issues.next_turn_signal))
        .addColumn('failure_category', varchar(issues.failure_category))
        .addColumn('category_override', varchar(issues.category_override))
        .addColumn('confirm_state', varchar(issues.confirm_state), column => column.notNull())
        .addColumn('confirmed_by', varchar(issues.confirmed_by))
        .addColumn('root_cause', longText)
        .addColumn('status', varchar(issues.status), column => column.notNull())
        .addColumn('case_id', varchar(issues.case_id))
        .addColumn('case_draft', longText)
        .addColumn('fix_version', varchar(issues.fix_version))
        .addColumn('model_calls', 'integer', column => column.notNull())
        .addColumn('used_tokens', 'integer', column => column.notNull())
        .addColumn('judged_at', 'bigint')
        .addColumn('confirmed_at', 'bigint')
        .addColumn('converted_at', 'bigint')
        .addColumn('fixed_at', 'bigint')
        .addColumn('verified_at', 'bigint')
        .addColumn('updated_at', 'bigint', column => column.notNull())
        .addUniqueConstraint('flywheel_issues_turn', ['review_id', 'session_id', 'turn'])
        .addUniqueConstraint('flywheel_issues_session', ['agent_id', 'session_id', 'turn', 'id'])
        .addUniqueConstraint('flywheel_issues_status', ['agent_id', 'status', 'asked_at', 'id'])
        .execute()
    },
  },
}
