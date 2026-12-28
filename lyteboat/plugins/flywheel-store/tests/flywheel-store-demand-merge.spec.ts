/**
 * Merging a candidate capability into another capability through
 * `flywheelStoreAgents.mergeDemand`: what a merge writes, what it carries
 * along, and which merges are refused.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { FlywheelCapability } from '@lyteboat/contracts/flywheel'
import { HELPER_SKILLS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, sampleRecord, syncHelper } from './fixtures/flywheel-store-host.ts'

const LATER = MORNING + 5 * MINUTE_MS

/** A host whose agent `helper` has the candidates `Gift wrapping` (turn 1), `Gift options` (turn 2), and `Engraving` (turn 3). */
async function hostWithCandidates(): Promise<Context> {
  const ctx = await mountFlywheelStore(flywheelDatabaseFile())
  await syncHelper(ctx)
  for (const [index, label] of ['Gift wrapping', 'Gift options', 'Engraving'].entries()) {
    await ctx.flywheelStore.recordEvaluation(sampleRecord(index + 1, { newDemand: { label, goal: `${label} for an order.` } }), { now: MORNING })
  }
  return ctx
}

async function capabilityOf(ctx: Context, name: string, agentId = 'helper'): Promise<FlywheelCapability> {
  const capability = (await ctx.flywheelStoreAgents.capabilities(agentId)).find(candidate => candidate.name === name)
  if (capability === undefined) throw new Error(`agent ${agentId} has no capability named ${name}`)
  return capability
}

const idOf = async (ctx: Context, name: string, agentId = 'helper'): Promise<string> => (await capabilityOf(ctx, name, agentId)).capabilityId

const merge = async (ctx: Context, source: string, target: string): ReturnType<Context['flywheelStoreAgents']['mergeDemand']> =>
  ctx.flywheelStoreAgents.mergeDemand('helper', { sourceCapabilityId: source, targetCapabilityId: target, now: LATER })

/** Which capability each of the agent's candidates is merged into, by name. */
async function mergesOf(ctx: Context): Promise<Record<string, string | undefined>> {
  const capabilities = await ctx.flywheelStoreAgents.capabilities('helper')
  const nameOf = (capabilityId: string | undefined): string | undefined => capabilities.find(capability => capability.capabilityId === capabilityId)?.name
  return Object.fromEntries(capabilities.filter(capability => capability.kind === 'candidate').map(capability => [capability.name, nameOf(capability.mergedInto)]))
}

describe('flywheelStoreAgents.mergeDemand', () => {
  test('points the candidate at another candidate and rewrites no judged turn', async () => {
    const ctx = await hostWithCandidates()
    const wrapping = await idOf(ctx, 'Gift wrapping')
    const before = await ctx.flywheelStore.readEvaluation(sampleRecord(1))

    const merged = await merge(ctx, wrapping, await idOf(ctx, 'Gift options'))

    expect(merged).toEqual({ ok: true })
    expect(await mergesOf(ctx)).toEqual({ 'Gift wrapping': 'Gift options', 'Gift options': undefined, 'Engraving': undefined })
    expect(before?.newDemandCapabilityId).toBe(wrapping)
    expect(await ctx.flywheelStore.readEvaluation(sampleRecord(1))).toEqual(before)
  })

  test('merges a candidate into a built capability whose skill the agent has', async () => {
    const ctx = await hostWithCandidates()

    const merged = await merge(ctx, await idOf(ctx, 'Engraving'), 'skill-orders')

    expect(merged).toEqual({ ok: true })
    expect(await capabilityOf(ctx, 'Engraving')).toMatchObject({ kind: 'candidate', mergedInto: 'skill-orders' })
    expect(await capabilityOf(ctx, 'Order lookup')).not.toHaveProperty('mergedInto')
  })

  test('carries along the candidates already merged into the one that is merged away', async () => {
    const ctx = await hostWithCandidates()
    await merge(ctx, await idOf(ctx, 'Gift wrapping'), await idOf(ctx, 'Gift options'))

    const merged = await merge(ctx, await idOf(ctx, 'Gift options'), await idOf(ctx, 'Engraving'))

    expect(merged).toEqual({ ok: true })
    expect(await mergesOf(ctx)).toEqual({ 'Gift wrapping': 'Engraving', 'Gift options': 'Engraving', 'Engraving': undefined })
  })

  test('refuses a source that is unknown, built, already merged, or another agent\'s, and writes nothing', async () => {
    const ctx = await hostWithCandidates()
    await ctx.flywheelStoreAgents.sync({ agentId: 'other', skills: HELPER_SKILLS, now: MORNING })
    await ctx.flywheelStore.recordEvaluation(sampleRecord(1, { newDemand: { label: 'Bulk orders', goal: 'Order many at once.' } }, { agentId: 'other' }), { now: MORNING })
    const options = await idOf(ctx, 'Gift options')
    const wrapping = await idOf(ctx, 'Gift wrapping')
    await merge(ctx, wrapping, options)

    const refusals = [
      await merge(ctx, 'candidate-unknown', options),
      await merge(ctx, 'skill-refunds', options),
      await merge(ctx, wrapping, await idOf(ctx, 'Engraving')),
      await merge(ctx, await idOf(ctx, 'Bulk orders', 'other'), options),
    ]

    expect(refusals).toEqual(Array.from({ length: 4 }, () => ({ ok: false, reason: 'source_not_found' })))
    expect(await mergesOf(ctx)).toEqual({ 'Gift wrapping': 'Gift options', 'Gift options': undefined, 'Engraving': undefined })
    expect(await capabilityOf(ctx, 'Refunds')).not.toHaveProperty('mergedInto')
  })

  test('refuses a target that is the source, unknown, another agent\'s, merged away, or a built capability whose skill left', async () => {
    const ctx = await hostWithCandidates()
    await ctx.flywheelStoreAgents.sync({ agentId: 'other', skills: [{ capabilityId: 'skill-export', skill: 'export', name: 'Export', description: 'Exports orders.' }], now: MORNING })
    const engraving = await idOf(ctx, 'Engraving')
    const wrapping = await idOf(ctx, 'Gift wrapping')
    await merge(ctx, wrapping, await idOf(ctx, 'Gift options'))
    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: HELPER_SKILLS.slice(0, 1), now: LATER })

    const refusals = [
      await merge(ctx, engraving, engraving),
      await merge(ctx, engraving, 'candidate-unknown'),
      await merge(ctx, engraving, 'skill-export'),
      await merge(ctx, engraving, wrapping),
      await merge(ctx, engraving, 'skill-refunds'),
    ]

    expect(refusals).toEqual(Array.from({ length: 5 }, () => ({ ok: false, reason: 'invalid_target' })))
    expect(await capabilityOf(ctx, 'Engraving')).not.toHaveProperty('mergedInto')
  })
})
