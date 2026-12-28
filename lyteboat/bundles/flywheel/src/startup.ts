/**
 * The flywheel app's command-line provider. `lyteboat flywheel --agents <dir>`
 * runs the scoring process; `status` prints the database's state, the agents,
 * and the job counts; `score` judges one turn now and prints the judging;
 * `db export` prints the tables' DDL. `--ontology <dir>` is the ontology root
 * an agent that names domains needs to mount. A bad flag or a missing directory is a
 * usage error (exit 2), so nothing is provided.
 * @module @lyteboat/flywheel/startup
 */

import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command } from 'commander'
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'
import type { FlywheelJudgeModel, FlywheelTurnRef } from '@lyteboat/contracts/flywheel'

/** Service provided by this plugin and injected by the rows of the flywheel bundle. */
export const LYTEBOAT_FLYWHEEL_STARTUP_SERVICE = 'lyteboatFlywheelStartup'

/** What `lyteboat flywheel` was asked to do. */
export type LyteboatFlywheelCommand =
  | { kind: 'run' }
  | { kind: 'status' }
  | { kind: 'score'; turn: FlywheelTurnRef; /** Store the judging as the turn's evaluation. */ save: boolean }
  | { kind: 'db-export' }

/** What the rows read from {@link LYTEBOAT_FLYWHEEL_STARTUP_SERVICE}. */
export interface LyteboatFlywheelStartupValues {
  command: LyteboatFlywheelCommand
  /** Absolute agent roots; empty for the commands that read only the database. */
  agentRoots: string[]
  /** The ontology root (`--ontology`), absolute; absent: no ontology is loaded, and an agent that names a domain fails to mount. */
  ontologyRoot?: string
  /** The model every judging is made with, in place of each agent's declared one. */
  model?: FlywheelJudgeModel
  /** Whether this process creates the database and migrates its tables: the scoring process, and a `score` that stores. The runner asks the store to. */
  migrate: boolean
  result: 'text' | 'json'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    lyteboatFlywheelStartup: LyteboatFlywheelStartupValues
  }
}

const collect = (value: string, previous: string[] = []): string[] => [...previous, value]

const USAGE = { exitCode: 2 }

interface SharedOptions {
  agents?: string[]
  ontology?: string
  model?: string
  result: string
}

function agentRootsOf(program: Command, options: SharedOptions, required: boolean): string[] {
  const agentRoots = (options.agents ?? []).map(dir => resolve(dir))
  if (required && agentRoots.length === 0) program.error('error: at least one --agents directory is required', USAGE)
  for (const dir of agentRoots) {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) program.error(`error: --agents directory not found: ${dir}`, USAGE)
  }
  return agentRoots
}

/** The `--ontology` directory, absolute; undefined when the flag is absent. A path that is no directory is a usage error. */
function ontologyRootOf(program: Command, dir: string | undefined): string | undefined {
  if (dir === undefined) return undefined
  const root = resolve(dir)
  if (!existsSync(root) || !statSync(root).isDirectory()) program.error(`error: --ontology directory not found: ${root}`, USAGE)
  return root
}

function modelOf(program: Command, options: SharedOptions): FlywheelJudgeModel | undefined {
  if (options.model === undefined) return undefined
  const slash = options.model.indexOf('/')
  if (slash <= 0 || slash === options.model.length - 1) program.error('error: --model must be <provider>/<model>', USAGE)
  return { provider: options.model.slice(0, slash), model: options.model.slice(slash + 1) }
}

function valuesOf(program: Command, options: SharedOptions, command: LyteboatFlywheelCommand, agentsRequired: boolean): LyteboatFlywheelStartupValues {
  if (options.result !== 'text' && options.result !== 'json') program.error('error: --result must be text or json', USAGE)
  const model = modelOf(program, options)
  const ontologyRoot = ontologyRootOf(program, options.ontology)
  return {
    command,
    agentRoots: agentRootsOf(program, options, agentsRequired),
    ...ontologyRoot === undefined ? {} : { ontologyRoot },
    ...model === undefined ? {} : { model },
    migrate: command.kind === 'run' || (command.kind === 'score' && command.save),
    // program.error() exits, but TypeScript cannot narrow through it.
    result: options.result === 'json' ? 'json' : 'text',
  }
}

function flywheelProgram(provide: (values: LyteboatFlywheelStartupValues) => void): Command {
  const program = new Command()
    .name('lyteboat flywheel')
    .description('Score the turns the agents answered: find ended turns, judge each with a model within the agent\'s token budget, and keep the scores in the database the Studio reads.')
    .helpOption('-h, --help', 'show this help')
    .option('--agents <dir>', 'a directory of agents (repeatable, at least one)', collect)
    .option('--ontology <dir>', 'the ontology root: each subdirectory with a src/index.ts is one domain; needed by an agent that names ontology domains')
    .option('--model <provider/model>', 'judge with this model in place of each agent\'s declared one')
    .option('--result <format>', 'text, or json (one object on stdout)', 'text')
    .addHelpText('after', `
Examples:
  lyteboat flywheel --agents ./agents                                         score new turns until stopped
  lyteboat flywheel status                                                    the database, the agents, and the job counts
  lyteboat flywheel score --agents ./agents --agent finance --session <id> --turn 1   judge one turn now and print it
  lyteboat flywheel db export                                                 print the tables' DDL
`)
  program.action(() => { provide(valuesOf(program, program.opts<SharedOptions>(), { kind: 'run' }, true)) })
  program.command('status')
    .description('print the database\'s state, the agents, and the job counts')
    .action(() => { provide(valuesOf(program, program.opts<SharedOptions>(), { kind: 'status' }, false)) })
  program.command('score')
    .description('judge one turn now and print the judging')
    .requiredOption('--agent <id>', 'the agent that answered')
    .requiredOption('--session <id>', 'the session')
    .requiredOption('--turn <n>', 'the turn\'s number in the session')
    .option('--save', 'store the judging as the turn\'s evaluation', false)
    .action((scoreOptions: { agent: string; session: string; turn: string; save: boolean }) => {
      const turn = Number(scoreOptions.turn)
      if (!Number.isInteger(turn) || turn < 0) program.error('error: --turn must be a turn number', USAGE)
      provide(valuesOf(program, program.opts<SharedOptions>(), { kind: 'score', turn: { agentId: scoreOptions.agent, sessionId: scoreOptions.session, turn }, save: scoreOptions.save }, true))
    })
  program.command('db').description('database commands')
    .command('export')
    .description('print the DDL of the flywheel\'s tables, for a database account that may not create them')
    .action(() => { provide(valuesOf(program, program.opts<SharedOptions>(), { kind: 'db-export' }, false)) })
  return program
}

export default class LyteboatFlywheelStartup {
  /** Services required before the invocation can be read. */
  static inject = ['cmdlineArgs']

  /**
   * Parse and provide the invocation.
   * @param ctx - plugin context carrying the command line.
   */
  constructor(ctx: Context) {
    parseCmdline(ctx, flywheelProgram(values => { ctx.provide(LYTEBOAT_FLYWHEEL_STARTUP_SERVICE, values) }))
  }
}
