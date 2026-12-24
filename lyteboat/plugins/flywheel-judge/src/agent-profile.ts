/**
 * An agent's diagnosis file, read from its directory: what the agent says
 * about its own scope, for a judge. A missing file is no profile; a file that
 * does not parse, or has a key the schema does not know, is an error that
 * names the file.
 * @module @lyteboat/flywheel-judge/agent-profile
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { FLYWHEEL_AGENT_PROFILE_FILE, flywheelAgentProfileSchema } from '@lyteboat/contracts/flywheel'
import type { FlywheelAgentProfile } from '@lyteboat/contracts/flywheel'

/**
 * @param agentDir - an agent's directory.
 * @returns its diagnosis file, or undefined when it has none.
 * @throws when the file does not parse or fails its schema.
 */
export function readFlywheelAgentProfile(agentDir: string): FlywheelAgentProfile | undefined {
  const file = join(agentDir, FLYWHEEL_AGENT_PROFILE_FILE)
  if (!existsSync(file)) return undefined
  let document: unknown
  try {
    document = load(readFileSync(file, 'utf8'))
  } catch (error: unknown) {
    throw new Error(`lyteboat flywheel judge: ${file} does not parse: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  const checked = flywheelAgentProfileSchema.safeParse(document)
  if (!checked.success) {
    throw new Error(`lyteboat flywheel judge: ${file} is not a diagnosis file: ${checked.error.issues.map(issue => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`)
  }
  return checked.data
}
