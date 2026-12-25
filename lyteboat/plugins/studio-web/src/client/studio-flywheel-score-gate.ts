/**
 * Whether the pages show the flywheel, from the reading of `config/flywheel`,
 * and what the System drawer says when the flywheel's scores cannot be shown.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-gate
 */

import type { StudioFlywheelGate } from '@lyteboat/contracts/studio-flywheel'

/**
 * @param reading - the reading of `GET config/flywheel`: its last answer, and the error of the last reading when it failed.
 * @returns whether the pages show the flywheel's entries and scores; null while the first answer is on its way. A gate that could not be read is a closed gate: a Studio that cannot learn whether the flywheel is there shows none of it, and a page that waits for the gate does not wait forever.
 */
export function isStudioFlywheelShown({ answer, error }: { answer: StudioFlywheelGate | null; error: string | null }): boolean | null {
  if (answer !== null) return answer.available
  return error === null ? null : false
}

/**
 * @param gate - the answer of `GET config/flywheel`; null while it is not read.
 * @returns what an operator should do about a database the Studio cannot use; null when the flywheel is shown, and for a Studio that has none (no store mounted, no database made), which has nothing to fix.
 */
export function studioFlywheelGateNotice(gate: StudioFlywheelGate | null): string | null {
  if (gate === null || gate.available) return null
  switch (gate.reason) {
    case 'not_mounted':
    case 'missing': return null
    case 'older':
    case 'newer':
    case 'read_only':
    case 'time_zone': return gate.message
  }
}
