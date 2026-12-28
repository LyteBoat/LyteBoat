/**
 * The ontology commands' command-line provider. `lyteboat ontology check`,
 * `build`, `search <query>`, and `impact <node-id>` each compile the domains
 * under `--ontology <dir>` (default `./ontology`) and print one answer;
 * `--result json` prints it as one JSON object instead of text. A bad flag is
 * or an `--ontology` that is no directory is a usage error (exit 2), so
 * nothing is provided. Whether the directory holds a domain is the compiler's
 * to say: the runner row reports it.
 * @module @lyteboat/ontology-cli/startup
 */

import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command } from 'commander'
import type { Context } from '@deepseek-ai/cordis'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'

/** Service provided by this plugin and injected by the ontology and runner rows. */
export const LYTEBOAT_ONTOLOGY_CLI_STARTUP_SERVICE = 'lyteboatOntologyCliStartup'

/** What `lyteboat ontology` was asked to do. */
export type LyteboatOntologyCliCommand =
  | { kind: 'check' }
  | { kind: 'build' }
  | { kind: 'search'; query: string; /** How many hits to list at most; absent: the ontology row's `searchLimit`. */ limit?: number }
  | { kind: 'impact'; nodeId: string }

/** What the rows read from {@link LYTEBOAT_ONTOLOGY_CLI_STARTUP_SERVICE}. */
export interface LyteboatOntologyCliStartupValues {
  command: LyteboatOntologyCliCommand
  /** The ontology root, absolute. */
  ontologyRoot: string
  result: 'text' | 'json'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    lyteboatOntologyCliStartup: LyteboatOntologyCliStartupValues
  }
}

const USAGE = { exitCode: 2 }

/** The directory the commands read when `--ontology` is absent, relative to the working directory. */
const DEFAULT_ONTOLOGY_DIR = 'ontology'

interface SharedOptions {
  ontology: string
  result: string
}

function valuesOf(program: Command, command: LyteboatOntologyCliCommand): LyteboatOntologyCliStartupValues {
  const options = program.opts<SharedOptions>()
  if (options.result !== 'text' && options.result !== 'json') program.error('error: --result must be text or json', USAGE)
  const ontologyRoot = resolve(options.ontology)
  if (!existsSync(ontologyRoot) || !statSync(ontologyRoot).isDirectory()) program.error(`error: --ontology directory not found: ${ontologyRoot}`, USAGE)
  return {
    command,
    ontologyRoot,
    // program.error() exits, but TypeScript cannot narrow through it.
    result: options.result === 'json' ? 'json' : 'text',
  }
}

function ontologyProgram(provide: (values: LyteboatOntologyCliStartupValues) => void): Command {
  const program = new Command()
    .name('lyteboat ontology')
    .description('Compile the domains under an ontology root and print what the checks found, what each domain holds, the nodes a phrase names, or what a change to one node touches. It reads source only: no agent, no database, no model.')
    .helpOption('-h, --help', 'show this help')
    .option('--ontology <dir>', 'the ontology root: each subdirectory with a src/index.ts is one domain', DEFAULT_ONTOLOGY_DIR)
    .option('--result <format>', 'text, or json (one object on stdout)', 'text')
    .addHelpText('after', `
Exit codes: 0 done; 1 the checks found an error (check, build), nothing matched (search), or no such node (impact); 2 a bad flag, or --ontology is no ontology root.

Examples:
  lyteboat ontology check --ontology ./ontology                          list the errors and warnings of the checks
  lyteboat ontology build --ontology ./ontology                          the version, each domain's nodes by kind, then the checks
  lyteboat ontology search 取消订单 --ontology ./ontology                 the nodes a phrase names, best first
  lyteboat ontology impact order.no_parcel_shipped --ontology ./ontology  the actions, rules, and tests a change to one node touches
`)
  program.command('check')
    .description('check the ontology; exit 1 when a check finds an error')
    .action(() => { provide(valuesOf(program, { kind: 'check' })) })
  program.command('build')
    .description('compile the ontology, list what each domain holds, then report the checks; exit 1 when a check finds an error')
    .action(() => { provide(valuesOf(program, { kind: 'build' })) })
  program.command('search')
    .description('find nodes by what a user says: a label, an alias, an id, or business words; exit 1 when nothing matches')
    .argument('<query>', 'what the user says')
    .option('-n, --limit <count>', 'list at most this many hits')
    .action((query: string, options: { limit?: string }) => {
      const limit = options.limit === undefined ? undefined : Number(options.limit)
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) program.error(`error: --limit must be a positive integer, not ${String(options.limit)}`, USAGE)
      provide(valuesOf(program, { kind: 'search', query, ...limit === undefined ? {} : { limit } }))
    })
  program.command('impact')
    .description('list the actions, rules, and tests a change to one node touches, with the layer and the node each is reached through; exit 1 when there is no such node')
    .argument('<node-id>', 'the node that changes, such as order.no_parcel_shipped')
    .action((nodeId: string) => { provide(valuesOf(program, { kind: 'impact', nodeId })) })
  return program
}

export default class LyteboatOntologyCliStartup {
  /** Services required before the invocation can be read. */
  static inject = ['cmdlineArgs']

  /**
   * Parse and provide the invocation.
   * @param ctx - plugin context carrying the command line.
   */
  constructor(ctx: Context) {
    parseCmdline(ctx, ontologyProgram(values => { ctx.provide(LYTEBOAT_ONTOLOGY_CLI_STARTUP_SERVICE, values) }))
  }
}
