/**
 * What the System drawer says when the flywheel's scores cannot be shown.
 * @module @lyteboat/studio-web/client/studio-flywheel-score-gate
 */

import type { StudioFlywheelGate } from '@lyteboat/contracts/studio-flywheel'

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
