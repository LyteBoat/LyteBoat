/**
 * The `flywheelStoreAgents` service: making an agent known, keeping its built
 * capabilities in line with its skills, what an operator changes, and the
 * scoring process's heartbeat.
 */
import { describe, expect, test } from 'vitest'
import { DAY_MS, HELPER_SKILLS, MINUTE_MS, MORNING, flywheelDatabaseFile, mountFlywheelStore, syncHelper } from './fixtures/flywheel-store-host.ts'

describe('flywheelStoreAgents.sync', () => {
  test('a new agent starts enabled, scored from now, in the configured time zone, with its skills as built capabilities', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const state = await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: HELPER_SKILLS, now: MORNING })

    expect(state).toEqual({ agentId: 'helper', enabled: true, paused: false, startedAt: MORNING, scannedTo: MORNING, timeZone: 'Asia/Shanghai', rateTier: 'adaptive', usedTokensToday: 0 })
    expect(await ctx.flywheelStoreAgents.capabilities('helper')).toEqual([
      { agentId: 'helper', capabilityId: 'skill-orders', kind: 'built', skill: 'orders', name: 'Order lookup', description: 'Finds an order and its state.', enabled: true },
      { agentId: 'helper', capabilityId: 'skill-refunds', kind: 'built', skill: 'refunds', name: 'Refunds', description: 'Starts and tracks a refund.', enabled: true },
    ])
  })

  test('a later sync adds new skills, takes changed names, and disables the skills that left without removing them', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreAgents.update('helper', { paused: true })

    const state = await ctx.flywheelStoreAgents.sync({
      agentId: 'helper',
      skills: [
        { capabilityId: 'skill-orders', skill: 'orders', name: 'Orders', description: 'Finds and changes an order.' },
        { capabilityId: 'general', name: 'General answer', description: 'Answers without a skill.' },
      ],
      now: MORNING + DAY_MS,
    })

    expect(state).toMatchObject({ startedAt: MORNING, scannedTo: MORNING, paused: true })
    expect((await ctx.flywheelStoreAgents.capabilities('helper')).map(capability => [capability.capabilityId, capability.name, capability.enabled, capability.skill])).toEqual([
      ['general', 'General answer', true, undefined],
      ['skill-orders', 'Orders', true, 'orders'],
      ['skill-refunds', 'Refunds', false, 'refunds'],
    ])
  })

  test('a skill that comes back is enabled again, and an agent synced without skills has every built capability disabled', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: [], now: MORNING + 1 })
    const none = (await ctx.flywheelStoreAgents.capabilities('helper')).map(capability => capability.enabled)
    await syncHelper(ctx)

    expect(none).toEqual([false, false])
    expect((await ctx.flywheelStoreAgents.capabilities('helper')).map(capability => capability.enabled)).toEqual([true, true])
  })

  test('records why the agent cannot be scored, and clears it when it can', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const blocked = await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: [], blockedReason: 'the agent declares no model', now: MORNING })
    const cleared = await ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills: [], now: MORNING + 1 })

    expect(blocked.blockedReason).toBe('the agent declares no model')
    expect(cleared).not.toHaveProperty('blockedReason')
  })

  test('refuses an agent from a process configured for another time zone than the first agent recorded', async () => {
    const file = flywheelDatabaseFile()
    const shanghai = await mountFlywheelStore(file)
    const berlin = await mountFlywheelStore(file, { migrate: true, timeZone: 'Europe/Berlin' })
    await syncHelper(shanghai)

    await expect(berlin.flywheelStoreAgents.sync({ agentId: 'other', skills: [], now: MORNING })).rejects.toThrow('cuts days in Asia/Shanghai')
    expect((await shanghai.flywheelStoreAgents.list()).map(agent => agent.agentId)).toEqual(['helper'])
  })
})

describe('flywheelStoreAgents.sync and the columns\' declared lengths', () => {
  test('refuses an agent id of 65 characters, naming the column and its length, and makes no agent known', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    const refused = ctx.flywheelStoreAgents.sync({ agentId: 'a'.repeat(65), skills: HELPER_SKILLS, now: MORNING })

    await expect(refused).rejects.toThrow('flywheel_agents.agent_id holds at most 64 characters, and the value to store has 65')
    expect(await ctx.flywheelStoreAgents.list()).toEqual([])
  })

  test('refuses a capability id longer than its column, and writes nothing of the agent', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const skills = [...HELPER_SKILLS, { capabilityId: 's'.repeat(65), name: 'Long', description: 'A skill with a long name.' }]

    const refused = ctx.flywheelStoreAgents.sync({ agentId: 'helper', skills, now: MORNING })

    await expect(refused).rejects.toThrow('flywheel_capabilities.capability_id holds at most 64 characters')
    expect(await ctx.flywheelStoreAgents.list()).toEqual([])
    expect(await ctx.flywheelStoreAgents.capabilities('helper')).toEqual([])
  })

  test('takes an agent id and a capability id of exactly 64 characters', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const agentId = 'a'.repeat(64)

    await ctx.flywheelStoreAgents.sync({ agentId, skills: [{ capabilityId: 's'.repeat(64), name: 'Long', description: 'A skill with a long name.' }], now: MORNING })

    expect((await ctx.flywheelStoreAgents.capabilities(agentId)).map(capability => capability.capabilityId)).toEqual(['s'.repeat(64)])
  })
})

describe('flywheelStoreAgents.update', () => {
  test('changes only what it names and answers the new state', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    const disabled = await ctx.flywheelStoreAgents.update('helper', { enabled: false })
    const faster = await ctx.flywheelStoreAgents.update('helper', { rateTier: 'x4', paused: true })

    expect(disabled).toMatchObject({ enabled: false, paused: false, rateTier: 'adaptive' })
    expect(faster).toMatchObject({ enabled: false, paused: true, rateTier: 'x4' })
  })

  test('enabling a disabled agent starts its scoring anew from the time of the call', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    await ctx.flywheelStoreAgents.heartbeat('helper', { workerId: 'w1', now: MORNING + MINUTE_MS, scannedTo: MORNING + MINUTE_MS })
    const disabled = await ctx.flywheelStoreAgents.update('helper', { enabled: false })
    const before = Date.now()

    const enabled = await ctx.flywheelStoreAgents.update('helper', { enabled: true })

    expect(disabled).toMatchObject({ enabled: false, startedAt: MORNING, scannedTo: MORNING + MINUTE_MS })
    expect(enabled?.enabled).toBe(true)
    expect(enabled?.startedAt).toBeGreaterThanOrEqual(before)
    expect(enabled?.scannedTo).toBe(enabled?.startedAt)
  })

  test('enabling an agent that is enabled, pausing, and resuming leave where its scoring started and how far it was scanned', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)

    await ctx.flywheelStoreAgents.update('helper', { enabled: true })
    await ctx.flywheelStoreAgents.update('helper', { paused: true })
    const resumed = await ctx.flywheelStoreAgents.update('helper', { paused: false, enabled: true })

    expect(resumed).toMatchObject({ enabled: true, paused: false, startedAt: MORNING, scannedTo: MORNING })
  })

  test('answers undefined for an agent the store does not know', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    expect(await ctx.flywheelStoreAgents.update('nobody', { enabled: false })).toBeUndefined()
    expect(await ctx.flywheelStoreAgents.list()).toEqual([])
  })
})

describe('flywheelStoreAgents.heartbeat', () => {
  test('records which process serves the agent and moves the scanned time forward only', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx)
    const agents = ctx.flywheelStoreAgents

    await agents.heartbeat('helper', { workerId: 'w1', now: MORNING + MINUTE_MS, scannedTo: MORNING + 30_000 })
    await agents.heartbeat('helper', { workerId: 'w2', now: MORNING + 2 * MINUTE_MS, scannedTo: MORNING + 10_000 })
    await agents.heartbeat('helper', { workerId: 'w2', now: MORNING + 3 * MINUTE_MS })

    expect(await agents.list()).toMatchObject([{ agentId: 'helper', workerId: 'w2', heartbeatAt: MORNING + 3 * MINUTE_MS, scannedTo: MORNING + 30_000 }])
  })

  test('does nothing for an agent the store does not know', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())

    await ctx.flywheelStoreAgents.heartbeat('nobody', { workerId: 'w1', now: MORNING })

    expect(await ctx.flywheelStoreAgents.list()).toEqual([])
  })

  test('ends the heartbeat of every agent a stopped process served last, and leaves the scan position', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const agents = ctx.flywheelStoreAgents
    await syncHelper(ctx)
    await syncHelper(ctx, 'second')
    await agents.heartbeat('helper', { workerId: 'w1', now: MORNING + MINUTE_MS, scannedTo: MORNING + MINUTE_MS })
    await agents.heartbeat('second', { workerId: 'w1', now: MORNING + MINUTE_MS })

    await agents.endHeartbeat('w1', MORNING + 2 * MINUTE_MS)

    const states = await agents.list()
    expect(states.map(state => [state.agentId, state.scannedTo])).toEqual([['helper', MORNING + MINUTE_MS], ['second', MORNING]])
    for (const state of states) {
      expect(state).not.toHaveProperty('heartbeatAt')
      expect(state).not.toHaveProperty('workerId')
    }
  })

  test('keeps the heartbeat of an agent another process has served since', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    const agents = ctx.flywheelStoreAgents
    await syncHelper(ctx)
    await agents.heartbeat('helper', { workerId: 'w1', now: MORNING + MINUTE_MS })
    await agents.heartbeat('helper', { workerId: 'w2', now: MORNING + 2 * MINUTE_MS })

    await agents.endHeartbeat('w1', MORNING + 3 * MINUTE_MS)

    expect(await agents.list()).toMatchObject([{ agentId: 'helper', workerId: 'w2', heartbeatAt: MORNING + 2 * MINUTE_MS }])
  })
})

describe('flywheelStoreAgents.list', () => {
  test('lists agents by id, with the day\'s settled tokens and live reservations as used', async () => {
    const ctx = await mountFlywheelStore(flywheelDatabaseFile())
    await syncHelper(ctx, 'zeta')
    await syncHelper(ctx, 'alpha')
    await ctx.flywheelStoreJobs.enqueue([1, 2].map(turn => ({ kind: 'evaluate' as const, agentId: 'alpha', sessionId: 's1', turn })), MORNING)
    const request = { workerId: 'w1', now: MORNING, leaseMs: 120_000, reserveTokens: 20_000, dailyTokenLimit: 1_000_000, minuteTokenLimit: 200_000 }
    const first = await ctx.flywheelStoreJobs.claim(request)
    await ctx.flywheelStoreJobs.claim(request)
    if (first === undefined) throw new Error('nothing was claimed')
    await ctx.flywheelStoreJobs.finish(first, { status: 'failed', now: MORNING + 1000, durationMs: 1000, usedTokens: 5000 })

    const during = await ctx.flywheelStoreAgents.list(MORNING + 1000)
    const afterTheLease = await ctx.flywheelStoreAgents.list(MORNING + 121_000)
    const nextDay = await ctx.flywheelStoreAgents.list(MORNING + DAY_MS)

    expect(during.map(agent => [agent.agentId, agent.usedTokensToday])).toEqual([['alpha', 25_000], ['zeta', 0]])
    expect(afterTheLease[0]?.usedTokensToday).toBe(5000)
    expect(nextDay[0]?.usedTokensToday).toBe(0)
  })
})
