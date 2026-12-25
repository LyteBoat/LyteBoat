import { expect, test } from 'vitest'
import type { StudioFlywheelGate } from '@lyteboat/contracts/studio-flywheel'
import { studioFlywheelGateNotice } from '../src/client/studio-flywheel-score-gate.ts'

type ClosedReason = Extract<StudioFlywheelGate, { available: false }>['reason']

const closed = (reason: ClosedReason): StudioFlywheelGate => ({ available: false, reason, message: `fix ${reason}` })

test('the System drawer says what to do about a flywheel database the Studio cannot use', () => {
  expect((['older', 'newer', 'read_only', 'time_zone'] as const).map(reason => studioFlywheelGateNotice(closed(reason)))).toEqual([
    'fix older', 'fix newer', 'fix read_only', 'fix time_zone',
  ])
})

test('the System drawer says nothing when the Studio has no flywheel, shows it, or has not read the gate', () => {
  expect([closed('not_mounted'), closed('missing'), { available: true } as const, null].map(studioFlywheelGateNotice)).toEqual([null, null, null, null])
})
