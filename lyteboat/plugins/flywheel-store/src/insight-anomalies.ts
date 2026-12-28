/**
 * What a span of days holds that someone should look at: turns that crossed
 * a boundary, failed to run, were wrongly turned away, hit a tool error, or
 * whose verification call failed.
 * @module @lyteboat/flywheel-store/insight-anomalies
 */

import type { FlywheelInsightAnomaly } from '@lyteboat/contracts/flywheel'
import type { FlywheelInsightTurn } from './insight-turn-rows.ts'

/**
 * @param turns - the span's judged turns.
 * @returns the kinds that occurred, the most severe first; a turn counts under every kind it is.
 */
export function flywheelInsightAnomaliesOf(turns: readonly FlywheelInsightTurn[]): FlywheelInsightAnomaly[] {
  const counts = { boundaryViolation: 0, systemError: 0, falseRejection: 0, toolError: 0, verificationFailed: 0 }
  for (const turn of turns) {
    if (turn.boundary === 'boundary_violation') counts.boundaryViolation += 1
    if (turn.runError) counts.systemError += 1
    if (turn.boundary === 'false_rejection') counts.falseRejection += 1
    if (turn.toolError) counts.toolError += 1
    if (turn.verificationFailed) counts.verificationFailed += 1
  }
  const anomalies: FlywheelInsightAnomaly[] = [
    { key: 'boundary_violation', level: 'P0', count: counts.boundaryViolation },
    { key: 'system_error', level: 'P0', count: counts.systemError },
    { key: 'false_rejection', level: 'P1', count: counts.falseRejection },
    { key: 'tool_error', level: 'P1', count: counts.toolError },
    { key: 'verification_failed', level: 'P2', count: counts.verificationFailed },
  ]
  return anomalies.filter(anomaly => anomaly.count > 0)
}
