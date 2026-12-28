import { expect, test } from 'vitest'
import type { StudioFlywheelGate } from '@lyteboat/contracts/studio-flywheel'
import { isStudioFlywheelShown, studioFlywheelGateNotice } from '../src/client/studio-flywheel-score-gate.ts'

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

test('the pages show the flywheel when the gate is open, and none of it when the gate is closed or could not be read', () => {
  expect(isStudioFlywheelShown({ answer: { available: true }, error: null })).toBe(true)
  expect(isStudioFlywheelShown({ answer: closed('missing'), error: null })).toBe(false)
  expect(isStudioFlywheelShown({ answer: null, error: 'the Studio did not answer' })).toBe(false)
})

test('whether the pages show the flywheel is unknown until the gate\'s first answer, and stays as last read when a later reading fails', () => {
  expect(isStudioFlywheelShown({ answer: null, error: null })).toBeNull()
  expect(isStudioFlywheelShown({ answer: { available: true }, error: 'the Studio did not answer' })).toBe(true)
})
