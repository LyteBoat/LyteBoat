/**
 * @lyteboat/flywheel — lyteboat's scoring process. The bundle patch rides
 * over dsh-base and the business base (@lyteboat/base): it declares the
 * agents, opens the database, and mounts the flywheel's store, judge, and
 * worker. This row runs once the tree has settled. For `lyteboat flywheel` it
 * has the store create the database and migrate its tables, starts the
 * worker's standing work, reports which agents are scored and with which
 * model, and stays while the worker works; when the tables are not usable it
 * starts nothing and exits 1 with the reason and what to do. A `score --save`
 * migrates the same way. For a command it prints the answer and exits: `status` 0 when
 * the database is usable and 1 when it is not; `score` 0 when the turn was
 * judged and 1 when it was not; `db export` 0; 2 on any other failure.
 * @module @lyteboat/flywheel
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@lyteboat/agent-catalog'
import type { LyteboatFlywheelStatus } from '@lyteboat/contracts/cli'
import { FLYWHEEL_DIMENSIONS, FLYWHEEL_JOB_KINDS, FLYWHEEL_JOB_STATUSES } from '@lyteboat/contracts/flywheel'
import type { FlywheelAgentState, FlywheelJudgeModel, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'
import type { FlywheelStoreAvailability } from '@lyteboat/flywheel-store'
import type {} from '@lyteboat/flywheel-store/agents'
import type {} from '@lyteboat/flywheel-store/jobs'
import type { FlywheelTurnScoring } from '@lyteboat/flywheel-worker'
import type { LyteboatFlywheelCommand } from './startup.ts'

/** What a command printed, and the exit code it ends the process with. */
interface CommandAnswer {
  text: string
  json: unknown
  exitCode: number
}

async function statusOf(ctx: Context): Promise<LyteboatFlywheelStatus> {
  const database = ctx.flywheelStore.availability()
  if (!database.available) return { database, agents: [] }
  return { database, agents: await ctx.flywheelStoreAgents.list(Date.now()), jobs: await ctx.flywheelStoreJobs.counts() }
}

function agentLine(agent: FlywheelAgentState): string {
  const state = agent.blockedReason !== undefined ? `not scored: ${agent.blockedReason}` : !agent.enabled ? 'off' : agent.paused ? 'paused' : 'scored'
  const heartbeat = agent.heartbeatAt === undefined ? 'no scoring process serves it' : `last served ${new Date(agent.heartbeatAt).toISOString()}`
  return `  ${agent.agentId}  ${state}  scanned to ${new Date(agent.scannedTo).toISOString()}  ${String(agent.usedTokensToday)} tokens today  ${heartbeat}`
}

function statusText(status: LyteboatFlywheelStatus): string {
  const { database } = status
  if (!database.available) return `lyteboat flywheel: the database is not usable (${database.reason}): ${database.message}\n`
  const lines = [`lyteboat flywheel: database ready (schema ${database.schemaVersion})`, `agents (${String(status.agents.length)}):`, ...status.agents.map(agentLine)]
  const { jobs } = status
  if (jobs !== undefined) {
    lines.push('jobs:')
    for (const kind of FLYWHEEL_JOB_KINDS) lines.push(`  ${kind}  ${FLYWHEEL_JOB_STATUSES.map(jobStatus => `${jobStatus} ${String(jobs[kind][jobStatus])}`).join('  ')}`)
  }
  return `${lines.join('\n')}\n`
}

function scoringText(turn: FlywheelTurnRef, scoring: FlywheelTurnScoring): string {
  const subject = `lyteboat flywheel: ${turn.agentId} ${turn.sessionId} turn ${String(turn.turn)}`
  if (!scoring.scored) return `${subject} was not judged (${scoring.reason}): ${scoring.message}\n`
  const { evaluation, stamp, modelCalls, usedTokens } = scoring.judging
  const scores = FLYWHEEL_DIMENSIONS.flatMap((dimension) => {
    const score = evaluation.dimensionScores[dimension]
    return score === undefined ? [] : [`${dimension} ${String(score)}`]
  })
  const lines = [
    `${subject}: ${evaluation.verdict}${evaluation.score === null ? '' : ` ${String(evaluation.score)}`} (${evaluation.boundary}, ${evaluation.verification})`,
    `  scores: ${scores.join('  ') || 'none judged'}`,
    `  capabilities: ${evaluation.capabilities.map(capability => capability.capability).join(', ') || 'none'}`,
    `  summary: ${evaluation.summary}`,
    ...evaluation.attributions.map(attribution => `  ${attribution.category}: ${attribution.explanation}`),
    `  judged by ${stamp.model} (rubric ${stamp.rubricVersion}, prompt ${stamp.promptVersion}): ${String(modelCalls)} model call(s), ${String(usedTokens)} tokens; ${scoring.saved ? 'stored' : 'not stored'}`,
  ]
  return `${lines.join('\n')}\n`
}

/** What an operator does about tables a process that migrates still cannot use. */
const DATABASE_REMEDIES: Readonly<Record<Extract<FlywheelStoreAvailability, { available: false }>['reason'], string>> = {
  missing: 'check that the database\'s directory can be written',
  older: 'check that the database file can be written, so its tables can be migrated',
  newer: 'run the build that migrated the database, or give this build a database of its own',
  read_only: 'make the database file writable for this process',
  time_zone: 'set the flywheel-store row\'s `timeZone` to the time zone the database records',
}

/**
 * Create the database and migrate the flywheel's tables.
 * @param ctx - the context carrying the store.
 * @throws with the reason and what to do, when the tables are not usable afterwards: nothing could be scored or stored.
 */
async function bringUpDatabase(ctx: Context): Promise<void> {
  const database = await ctx.flywheelStore.migrate()
  if (!database.available) throw new Error(`the flywheel's database is not usable (${database.reason}): ${database.message}; nothing can be scored, so nothing is started: ${DATABASE_REMEDIES[database.reason]}`)
}

async function answerOf(ctx: Context, command: Exclude<LyteboatFlywheelCommand, { kind: 'run' }>, request: { stopping: AbortSignal; model?: FlywheelJudgeModel }): Promise<CommandAnswer> {
  if (command.kind === 'status') {
    const status = await statusOf(ctx)
    return { text: statusText(status), json: status, exitCode: status.database.available ? 0 : 1 }
  }
  if (command.kind === 'db-export') {
    const ddl = await ctx.flywheelStore.exportDdl()
    return { text: ddl.endsWith('\n') ? ddl : `${ddl}\n`, json: { ddl }, exitCode: 0 }
  }
  const scoring = await ctx.flywheelWorker.scoreTurn(command.turn, { save: command.save, signal: request.stopping, ...request.model === undefined ? {} : { model: request.model } })
  return { text: scoringText(command.turn, scoring), json: scoring, exitCode: scoring.scored ? 0 : 1 }
}

export default class LyteboatFlywheelRunner {
  /** The rows this one reads. */
  static inject = ['agentCatalog', 'flywheelStore', 'flywheelStoreAgents', 'flywheelStoreJobs', 'flywheelWorker', 'lyteboatFlywheelStartup']

  /**
   * Report the scoring process once the catalog has declared its agents, or answer one command and exit.
   * @param ctx - plugin context carrying the catalog, the store, the worker, the invocation, and the launcher's exit request.
   */
  constructor(ctx: Context) {
    const exit = ctx.get('appExit')
    if (exit === undefined) throw new Error('lyteboat-flywheel: the launcher must provide ctx.appExit before the tree mounts')
    const stopping = new AbortController()
    ctx.effect(() => () => { stopping.abort() }, 'lyteboat-flywheel: abort a command under way')
    void (async () => {
      await ctx.get('loader')?.await()
      const { command, model, migrate, result: format } = ctx.lyteboatFlywheelStartup
      try {
        if (migrate) await bringUpDatabase(ctx)
        if (command.kind !== 'run') {
          const answer = await answerOf(ctx, command, { stopping: stopping.signal, ...model === undefined ? {} : { model } })
          process.stdout.write(format === 'json' ? `${JSON.stringify(answer.json)}\n` : answer.text)
          exit(answer.exitCode)
          return
        }
        ctx.flywheelWorker.start(model)
        await ctx.agentCatalog.whenReady()
        const served = ctx.flywheelWorker.served().map(agent => `${agent.agentId} (${agent.model === undefined ? `not scored: ${agent.blockedReason ?? 'no judging model'}` : `${agent.model.provider}/${agent.model.model}`})`)
        process.stdout.write(`lyteboat flywheel: scoring ${served.join(', ') || 'no agent'}\n`)
      } catch (error: unknown) {
        process.stderr.write(`lyteboat: ${error instanceof Error ? error.message : String(error)}\n`)
        exit(command.kind === 'run' ? 1 : 2)
      }
    })()
  }
}
