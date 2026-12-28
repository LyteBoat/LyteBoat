/**
 * The flywheel's tables as Kysely reads and writes them. Times are epoch
 * milliseconds, flags are 0 or 1 (no dialect binds a boolean the same way),
 * and JSON is text this package parses with its schemas. These types stay
 * inside the package.
 * @module @lyteboat/flywheel-store/flywheel-tables
 */

/** One agent's scoring state and token use. */
export interface FlywheelAgentsTable {
  agent_id: string
  enabled: number
  paused: number
  blocked_reason: string | null
  started_at: number
  scanned_to: number
  time_zone: string
  rate_tier: string
  /** The day (`YYYY-MM-DD` in `time_zone`) `used_tokens` counts, and the minute (epoch minutes) `minute_used_tokens` counts. */
  budget_day: string
  used_tokens: number
  budget_minute: number
  minute_used_tokens: number
  heartbeat_at: number | null
  worker_id: string | null
  updated_at: number
}

/** One capability or candidate demand of an agent. */
export interface FlywheelCapabilitiesTable {
  agent_id: string
  capability_id: string
  kind: string
  enabled: number
  skill: string | null
  name: string
  description: string
  merged_into: string | null
  created_at: number
  updated_at: number
}

/** One judged turn: the narrow row the statistics read, kept for good. */
export interface FlywheelTurnEvaluationsTable {
  id: string
  agent_id: string
  session_id: string
  turn: number
  user_id: string | null
  day: string
  asked_at: number
  trace_id: string | null
  outcome: string
  first_turn: number
  capability_id: string | null
  prior_capability_id: string | null
  score_task_resolution: number | null
  score_groundedness: number | null
  score_skill_match: number | null
  score_skill_compliance: number | null
  score: number | null
  verdict: string
  boundary: string
  verification: string
  /** A JSON array of attribution categories. */
  attributions: string
  clarification: number
  clarification_capability_id: string | null
  clarification_resolved: number | null
  new_demand_capability_id: string | null
  context_lost: number
  handoff: string | null
  model: string
  rubric_version: string
  prompt_version: string
  revision: number
  evaluated_at: number
}

/** The long text of one judged turn, removed whole once its retention ran out. */
export interface FlywheelTurnEvidenceTable {
  evaluation_id: string
  evaluated_at: number
  question_excerpt: string
  /** JSON: the evaluation, each call's raw output, and what was cut from the material. */
  evaluation: string
  raw_outputs: string
  cuts: string
}

/** One queued, running, or ended job. */
export interface FlywheelJobsTable {
  id: string
  dedupe_key: string
  kind: string
  agent_id: string
  batch: string | null
  day: string | null
  session_id: string | null
  turn: number | null
  review_id: string | null
  report_revision: number | null
  status: string
  priority: number
  worker_id: string | null
  lease_until: number | null
  fence: number
  attempts: number
  run_after: number
  reserved_tokens: number
  used_tokens: number
  duration_ms: number | null
  error_code: string | null
  created_at: number
  ended_at: number | null
  updated_at: number
}

/**
 * One attempt at one agent's report of one day. `markdown` and `quotes` (the
 * JSON list of the turns the text cites) are null until the attempt completes
 * and again once their retention ran out, as a failed attempt's `error` is;
 * `coverage` is JSON and stays, with the model and the report prompt's
 * version that wrote the text (`model` is null for a text no model wrote).
 */
export interface FlywheelDailyReportsTable {
  agent_id: string
  day: string
  revision: number
  status: string
  error: string | null
  error_code: string | null
  markdown: string | null
  quotes: string | null
  coverage: string | null
  model: string | null
  prompt_version: string | null
  created_at: number
  generated_at: number | null
}

/**
 * One deep review. `scope` is JSON (what it was started with); `summary` is
 * JSON and null while the review runs: its counts are then read from its
 * turns. Retention removes no review; a person deletes one.
 */
export interface FlywheelReviewsTable {
  id: string
  agent_id: string
  kind: string
  name: string
  scope: string
  status: string
  summary: string | null
  created_by: string
  created_at: number
  updated_at: number
  ended_at: number | null
}

/**
 * One turn of one deep review, and, once its verdict is `bad`, `fair`, or
 * `uncertain`, one issue. `judgment` is JSON (the review's conclusion, what
 * made it, and the model's raw outputs) and `case_draft` is JSON (where the
 * model's eval case draft stands); both, and `question_excerpt`, are cleared
 * once their retention ran out, unless a person confirmed the issue and it
 * is not fixed yet. `root_cause` is a person's text and always stays.
 * `review_id` stays after the review is deleted.
 */
export interface FlywheelIssuesTable {
  id: string
  review_id: string
  agent_id: string
  session_id: string
  turn: number
  user_id: string | null
  asked_at: number
  question_excerpt: string | null
  skill: string | null
  judge_status: string
  judge_error_code: string | null
  judge_error: string | null
  verdict: string | null
  score_task_resolution: number | null
  score_groundedness: number | null
  score_skill_match: number | null
  score_skill_compliance: number | null
  score: number | null
  judgment: string | null
  next_turn_signal: string | null
  failure_category: string | null
  category_override: string | null
  confirm_state: string
  confirmed_by: string | null
  root_cause: string | null
  status: string
  case_id: string | null
  case_draft: string | null
  fix_version: string | null
  model_calls: number
  used_tokens: number
  judged_at: number | null
  confirmed_at: number | null
  converted_at: number | null
  fixed_at: number | null
  verified_at: number | null
  updated_at: number
}

/** Every table of the flywheel. */
export interface FlywheelTables {
  flywheel_agents: FlywheelAgentsTable
  flywheel_capabilities: FlywheelCapabilitiesTable
  flywheel_turn_evaluations: FlywheelTurnEvaluationsTable
  flywheel_turn_evidence: FlywheelTurnEvidenceTable
  flywheel_jobs: FlywheelJobsTable
  flywheel_daily_reports: FlywheelDailyReportsTable
  flywheel_reviews: FlywheelReviewsTable
  flywheel_issues: FlywheelIssuesTable
}
