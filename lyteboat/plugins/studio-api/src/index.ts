/**
 * @lyteboat/studio-api — the Studio's HTTP API, `/api/studio/*` on the host
 * web server, JSON in and out. Every request passes the Host allowlist (the
 * loopback names and `trustedHosts`; any other Host is answered 421, which
 * keeps DNS rebinding out), and every answer carries `nosniff`, a
 * `default-src 'none'` CSP, and `no-store`. A route names the least role that
 * may call it; the caller comes from `studioAuth` (a bearer token, or the
 * gateway's headers). Request bodies are JSON, at most `maxBodyBytes`, and
 * checked against the schemas of `@lyteboat/contracts/studio`, an unknown key
 * included. Changes made through the API are appended to the Studio's audit
 * log. While the `ontology` service is mounted, `ontology/page` answers its
 * compiled graph, `ontology/runs` counts the run log of `ontologyStoreRuns`,
 * and an editor confirms or cancels an execution waiting in the chat dock.
 * The API reads the agents from `agentCatalog` and `agentInspector`,
 * their sessions from `sessionIndex`, serve's run metrics from
 * `turnMetricsReader`, and the eval runs and case files from `evalRecords`. A
 * day in a query or an answer is a calendar day of the configured `timeZone`.
 * The one session an editor makes is a test chat: while `chatApi`
 * is mounted, `POST agents/:id/chat` answers through it under the editor's
 * account as an operator, and a Studio without it has no such route; dsh's
 * own `/api` (the client connection) answers 404 here, since the Studio's
 * pages never use it. The one write to an agent is an admin's hot-fix of an
 * existing skill's SKILL.md; an eval run the Studio starts is a `lyteboat
 * eval` process of the launcher's bin (`lyteboatBin`), which a Studio the
 * launcher did not start has none of. The flywheel's endpoints (`flywheel/*`)
 * exist while the flywheel's store services are mounted, and answer while
 * the store says its tables can be used; `config/flywheel` tells the pages
 * which it is. Through them an editor writes one more kind of file into an
 * agent's directory: the eval case of an issue, under `evals/`, with the
 * formats of `flywheelRedactions` taken out of its text. A deep review holds
 * at most `flywheelReviewMaxTurns` turns.
 * @module @lyteboat/studio-api
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import type {} from '@lyteboat/agent-catalog'
import type {} from '@lyteboat/agent-inspector'
import type {} from '@lyteboat/chat-api'
import type {} from '@lyteboat/contracts'
import { FLYWHEEL_REVIEW_MAX_TURNS } from '@lyteboat/contracts/flywheel'
import type {} from '@lyteboat/eval-runner/records'
import type { FlywheelStore } from '@lyteboat/flywheel-store'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/cases'
import type {} from '@lyteboat/flywheel-store/insight'
import type {} from '@lyteboat/flywheel-store/issues'
import type {} from '@lyteboat/flywheel-store/jobs'
import type {} from '@lyteboat/flywheel-store/reports'
import type {} from '@lyteboat/flywheel-store/reviews'
import type {} from '@lyteboat/ontology'
import type {} from '@lyteboat/ontology-store/runs'
import type {} from '@lyteboat/session-index'
import type {} from '@lyteboat/studio-auth'
import type {} from '@lyteboat/turn-metrics/reader'
import { studioAgentRoutes } from './studio-agent-routes.ts'
import { StudioApiRouter } from './studio-api-router.ts'
import { StudioAudit } from './studio-audit.ts'
import { studioAuthRoutes } from './studio-auth-routes.ts'
import { StudioCalendar } from './studio-calendar.ts'
import { studioChatRoutes } from './studio-chat-routes.ts'
import { studioDashboardRoutes } from './studio-dashboard-routes.ts'
import { StudioEvalJobs } from './studio-eval-jobs.ts'
import { studioEvalRoutes } from './studio-eval-routes.ts'
import { studioFlywheelAgentRoutes } from './studio-flywheel-agent-routes.ts'
import { studioFlywheelCaseRoutes } from './studio-flywheel-case-routes.ts'
import { gatedStudioFlywheelRoutes, studioFlywheelGateRoutes } from './studio-flywheel-gate.ts'
import { studioFlywheelInsightRoutes } from './studio-flywheel-insight-routes.ts'
import { studioFlywheelIssueRoutes } from './studio-flywheel-issue-routes.ts'
import { StudioFlywheelIssueWrites } from './studio-flywheel-issue-writes.ts'
import { StudioFlywheelMergeCounts } from './studio-flywheel-merge-counts.ts'
import { STUDIO_FLYWHEEL_DEFAULT_REDACTIONS, compileStudioFlywheelRedactions, studioFlywheelDefaultRedactionsLeftOut, type StudioFlywheelRedactionRule } from './studio-flywheel-redaction.ts'
import { studioFlywheelReportRoutes } from './studio-flywheel-report-routes.ts'
import { studioFlywheelReviewRoutes } from './studio-flywheel-review-routes.ts'
import { studioFlywheelScoreRoutes } from './studio-flywheel-score-routes.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'
import { studioFlywheelTurnRoutes } from './studio-flywheel-turn-routes.ts'
import { studioOntologyRoutes, type StudioOntologyServices } from './studio-ontology-routes.ts'
import { studioOverviewRoutes } from './studio-overview-routes.ts'
import { studioSessionRoutes } from './studio-session-routes.ts'
import { studioSystemRoutes } from './studio-system-routes.ts'
import { studioWorkspaceRoutes } from './studio-workspace-routes.ts'

/** Where the API sits on the web server. */
export const STUDIO_API_PREFIX = '/api/studio'

export interface StudioApiConfig {
  /** Where the audit log lives; default `$LYTEBOAT_HOME/studio`, beside the accounts. */
  dir?: string
  /** Host header values accepted beside the loopback names: `name` (any port) or `name:port`. */
  trustedHosts?: string[]
  /** The agent roots, as the System page shows them. */
  agentRoots?: string[]
  /** The launcher's version, as the System page shows it. */
  lyteboatVersion?: string
  /** The tracing UI's URL for one trace, with `{trace_id}` where the id goes. */
  traceLinkTemplate?: string
  /** The IANA time zone the overview's days are counted in; default `Asia/Shanghai`. */
  timeZone?: string
  /** Environment variables the System page masks whatever their names; an eval process does not inherit them. */
  maskedEnv?: string[]
  maxBodyBytes?: number
  /** The launcher's bin an eval run starts (`node <bin> eval …`); without it the Studio cannot start one. */
  lyteboatBin?: string
  /** A scoring process serves an agent while its last heartbeat is younger than this; default two minutes. Without one, regenerating a daily report, starting a deep review, and asking for an eval case draft are refused. */
  flywheelWorkerStaleMs?: number
  /**
   * The formats taken out of an eval case's text before it leaves the Studio,
   * applied in order: each match of `pattern` (a regular expression) becomes
   * `placeholder`. Default: an email address, an 18-character id number, a
   * run of 12 or more digits, and an 11-digit mobile number. A deployment
   * that sets it lists every format it wants, its own (a customer number,
   * say) among them: the list replaces the defaults, and a default format it
   * leaves out is reported at load.
   */
  flywheelRedactions?: StudioFlywheelRedactionRule[]
  /** The most turns one deep review holds, from 1 to {@link FLYWHEEL_REVIEW_MAX_TURNS}, which is the default. */
  flywheelReviewMaxTurns?: number
}

const STUDIO_API_CONFIG_KEYS = new Set(['dir', 'trustedHosts', 'agentRoots', 'lyteboatVersion', 'traceLinkTemplate', 'timeZone', 'maskedEnv', 'maxBodyBytes', 'lyteboatBin', 'flywheelWorkerStaleMs', 'flywheelRedactions', 'flywheelReviewMaxTurns'])

const STUDIO_DEFAULT_FLYWHEEL_WORKER_STALE_MS = 120_000

/** The flywheel's store services: the endpoints under `flywheel/` are mounted while all of them are. */
const STUDIO_FLYWHEEL_STORE_SERVICES = ['flywheelStore', 'flywheelStoreAgents', 'flywheelStoreJobs', 'flywheelStoreInsight', 'flywheelStoreReports', 'flywheelStoreReviews', 'flywheelStoreIssues', 'flywheelStoreCases'] as const

const STUDIO_DEFAULT_TIME_ZONE = 'Asia/Shanghai'

/** An eval process's environment: the Studio's own, without the secrets it masks, in the Studio's lyteboat home. */
function studioEvalEnv(masked: readonly string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LYTEBOAT_HOME: dshHomePath() }
  for (const variable of masked) delete env[variable]
  return env
}

export default class StudioApiRoutes {
  /** The services the API answers from. */
  static inject = ['webServer', 'studioAuth', 'agentCatalog', 'agentInspector', 'sessionIndex', 'turnMetricsReader', 'evalRecords', 'lyteboatDistro']
  static Config: z<StudioApiConfig> = z.object({
    dir: z.string(),
    trustedHosts: z.array(z.string()).default([]),
    agentRoots: z.array(z.string()).default([]),
    lyteboatVersion: z.string(),
    traceLinkTemplate: z.string(),
    timeZone: z.string().default(STUDIO_DEFAULT_TIME_ZONE),
    maskedEnv: z.array(z.string()).default([]),
    maxBodyBytes: z.natural().default(1024 * 1024),
    lyteboatBin: z.string(),
    flywheelWorkerStaleMs: z.natural().min(1).default(STUDIO_DEFAULT_FLYWHEEL_WORKER_STALE_MS),
    flywheelRedactions: z.array(z.object({ name: z.string().required(), pattern: z.string().required(), placeholder: z.string().required() })).default([...STUDIO_FLYWHEEL_DEFAULT_REDACTIONS]),
    flywheelReviewMaxTurns: z.natural().min(1).max(FLYWHEEL_REVIEW_MAX_TURNS).default(FLYWHEEL_REVIEW_MAX_TURNS),
  })

  /**
   * Register `/api/studio` on the web server.
   * @param ctx - plugin context carrying the web server, studioAuth, the agent catalog, inspector, and session index, the turn-metrics reader, the eval records, and the distro marker.
   * @param studioApiConfig - the validated config.
   * @throws when a config key is unknown or the trace link template has no `{trace_id}`, the time zone does not exist, or a redaction's pattern does not compile or matches a placeholder.
   */
  constructor(ctx: Context, studioApiConfig: StudioApiConfig) {
    // schemastery passes unknown keys through; a misspelt one must not be ignored.
    const unknown = Object.keys(studioApiConfig).filter(key => !STUDIO_API_CONFIG_KEYS.has(key))
    if (unknown.length > 0) throw new Error(`studio-api: unknown config key ${unknown.map(key => JSON.stringify(key)).join(', ')}; allowed: ${[...STUDIO_API_CONFIG_KEYS].join(', ')}`)
    if (studioApiConfig.traceLinkTemplate !== undefined && !studioApiConfig.traceLinkTemplate.includes('{trace_id}')) {
      throw new Error('studio-api: traceLinkTemplate must hold {trace_id}, where a session\'s trace id goes')
    }
    const calendar = new StudioCalendar(studioApiConfig.timeZone ?? STUDIO_DEFAULT_TIME_ZONE)
    const redactionRules = studioApiConfig.flywheelRedactions ?? STUDIO_FLYWHEEL_DEFAULT_REDACTIONS
    const redactions = compileStudioFlywheelRedactions(redactionRules)
    const leftOut = studioFlywheelDefaultRedactionsLeftOut(redactionRules)
    if (leftOut.length > 0) ctx.logger.warn(`lyteboat studio api: flywheelRedactions replaces the default formats and leaves out ${leftOut.join(', ')}, so an eval case's text keeps what ${leftOut.length === 1 ? 'that format' : 'those formats'} would take out; list ${leftOut.length === 1 ? 'it' : 'them'} to keep redacting`)
    const studioDir = studioApiConfig.dir ?? dshHomePath('studio')
    const audit = new StudioAudit(studioDir, message => ctx.logger.warn(message))
    const jobs = new StudioEvalJobs(studioDir, studioApiConfig.lyteboatBin === undefined ? undefined : {
      bin: studioApiConfig.lyteboatBin,
      agentRoots: studioApiConfig.agentRoots ?? [],
      env: studioEvalEnv(studioApiConfig.maskedEnv ?? []),
    }, message => ctx.logger.warn(message))
    let flywheelStore: FlywheelStore | undefined
    // Both are optional rows: the routes answer an empty page or `recording: false` while one is not mounted.
    const ontologyServices: StudioOntologyServices = { ontology: undefined, runs: undefined }
    const router = new StudioApiRouter({
      prefix: STUDIO_API_PREFIX,
      trustedHosts: studioApiConfig.trustedHosts ?? [],
      maxBodyBytes: studioApiConfig.maxBodyBytes ?? 1024 * 1024,
      principal: headers => ctx.studioAuth.principal(headers),
      internalError: error => ctx.logger.error(`lyteboat studio api: ${error instanceof Error ? error.stack ?? error.message : String(error)}`),
    }, [
      ...studioAuthRoutes(ctx.studioAuth, audit),
      ...studioSystemRoutes(() => ({
        distro: ctx.lyteboatDistro,
        lyteboatVersion: studioApiConfig.lyteboatVersion,
        agentRoots: studioApiConfig.agentRoots ?? [],
        maskedEnv: studioApiConfig.maskedEnv ?? [],
        env: process.env,
      }), { traceLinkTemplate: studioApiConfig.traceLinkTemplate, timeZone: calendar.timeZone }),
      ...studioAgentRoutes(ctx.agentCatalog, audit),
      ...studioWorkspaceRoutes({ catalog: ctx.agentCatalog, inspector: ctx.agentInspector, audit }),
      ...studioSessionRoutes(ctx.sessionIndex),
      ...studioDashboardRoutes({ catalog: ctx.agentCatalog, metrics: ctx.turnMetricsReader }),
      ...studioOverviewRoutes({ catalog: ctx.agentCatalog, inspector: ctx.agentInspector, sessions: ctx.sessionIndex, metrics: ctx.turnMetricsReader, calendar }),
      ...studioEvalRoutes({ catalog: ctx.agentCatalog, records: ctx.evalRecords, jobs, audit }),
      ...studioFlywheelGateRoutes(() => flywheelStore),
      ...studioOntologyRoutes(() => ontologyServices, audit),
    ])
    // The router authenticates Studio accounts itself, so the web server admits every request to it.
    ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: STUDIO_API_PREFIX, auth: 'anonymous', handler: (request, response) => router.handle(request, response) }), 'studio-api: /api/studio')
    ctx.inject(['chatApi'], (chatCtx) => {
      chatCtx.effect(() => router.mount(studioChatRoutes(chatCtx.chatApi, audit)), 'studio-api: agents/:id/chat')
    })
    ctx.inject([...STUDIO_FLYWHEEL_STORE_SERVICES], (flywheelCtx) => {
      const services: StudioFlywheelServices = {
        store: flywheelCtx.flywheelStore,
        agents: flywheelCtx.flywheelStoreAgents,
        jobs: flywheelCtx.flywheelStoreJobs,
        insight: flywheelCtx.flywheelStoreInsight,
        reports: flywheelCtx.flywheelStoreReports,
        reviews: flywheelCtx.flywheelStoreReviews,
        issues: flywheelCtx.flywheelStoreIssues,
        cases: flywheelCtx.flywheelStoreCases,
        catalog: ctx.agentCatalog,
        inspector: ctx.agentInspector,
        metrics: ctx.turnMetricsReader,
        sessions: ctx.sessionIndex,
        records: ctx.evalRecords,
        redactions,
        calendar,
        audit,
        merges: new StudioFlywheelMergeCounts(),
        issueWrites: new StudioFlywheelIssueWrites(),
        workerStaleMs: studioApiConfig.flywheelWorkerStaleMs ?? STUDIO_DEFAULT_FLYWHEEL_WORKER_STALE_MS,
        reviewMaxTurns: studioApiConfig.flywheelReviewMaxTurns ?? FLYWHEEL_REVIEW_MAX_TURNS,
        warn: message => ctx.logger.warn(message),
      }
      flywheelCtx.effect(() => {
        flywheelStore = services.store
        const unmount = router.mount(gatedStudioFlywheelRoutes(services.store, [
          ...studioFlywheelAgentRoutes(services),
          ...studioFlywheelInsightRoutes(services),
          ...studioFlywheelReportRoutes(services),
          ...studioFlywheelScoreRoutes(services),
          ...studioFlywheelTurnRoutes(services),
          ...studioFlywheelReviewRoutes(services),
          ...studioFlywheelIssueRoutes(services),
          ...studioFlywheelCaseRoutes(services),
        ]))
        return () => {
          flywheelStore = undefined
          unmount()
        }
      }, 'studio-api: flywheel/*')
    })
    ctx.inject(['ontology'], (ontologyCtx) => {
      ontologyCtx.effect(() => {
        ontologyServices.ontology = ontologyCtx.ontology
        return () => { ontologyServices.ontology = undefined }
      }, 'studio-api: the ontology service')
    })
    ctx.inject(['ontologyStoreRuns'], (runsCtx) => {
      runsCtx.effect(() => {
        ontologyServices.runs = runsCtx.ontologyStoreRuns
        return () => { ontologyServices.runs = undefined }
      }, 'studio-api: the ontology run log')
    })
    // The session controller needs the client connection, which mounts dsh's
    // `/api` for dsh's own web client; the Studio has no such client, so a
    // request there, a signed-in dsh cookie included, is answered 404. The
    // listener refuses, so it does not call `next()`.
    ctx.inject(['connection'], (connectionCtx) => {
      connectionCtx.on('connection/request', async (_request, response) => {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
        response.end('not found')
      })
    })
  }
}
