/**
 * Whether the Studio shows the flywheel, over a real listener: what
 * `config/flywheel` answers without the flywheel's store, with a store on a
 * database no scoring process made, and with one that is migrated; that the
 * endpoints under `flywheel/` are not found until then and answer without a
 * restart once a scoring process makes the database; and which roles they
 * take.
 */
import { describe, expect, it, vi } from 'vitest'
import { DAY, ONE_DAY, scoringProcessHost, studioFlywheelFixture, syncFlywheelAgent } from './studio-flywheel-fixture.ts'

const FLYWHEEL_READS = [
  'flywheel/agents',
  'flywheel/availability?agent=alpha',
  `flywheel/status?agent=alpha&day=${DAY}`,
  `flywheel/alignment?agent=alpha&${ONE_DAY}`,
  `flywheel/paths?agent=alpha&${ONE_DAY}`,
  `flywheel/demands?agent=alpha&${ONE_DAY}`,
  `flywheel/trends?agent=alpha&day=${DAY}`,
  'flywheel/calendar?agent=alpha&month=2026-03',
  `flywheel/reports?agent=alpha&day=${DAY}`,
  `flywheel/fleet-summary?${ONE_DAY}`,
  'flywheel/agents/alpha/sessions/s1/evaluations',
]
const MERGE = { agentId: 'alpha', sourceCapabilityId: 'candidate-x', targetCapabilityId: 'skill-orders' }
const GENERATE = { agentId: 'alpha', day: DAY, expectedRevision: 0 }

describe('config/flywheel and the gate in front of flywheel/*', () => {
  it('config/flywheel says not_mounted and flywheel/agents is not found when the Studio runs without the flywheel store', async () => {
    const { get } = await studioFlywheelFixture({ store: false })

    const gate = await get('config/flywheel')
    const agents = await get('flywheel/agents')

    expect(gate).toMatchObject({ status: 200, body: { available: false, reason: 'not_mounted' } })
    expect(agents).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
  })

  it('config/flywheel says missing and every flywheel endpoint is not found when no scoring process made the database', async () => {
    const { get, post } = await studioFlywheelFixture({ store: { migrate: false } })

    const gate = await get<{ message: string }>('config/flywheel')
    const reads = await Promise.all(FLYWHEEL_READS.map(path => get(path)))
    const merge = await post('flywheel/demands/merge', MERGE)
    const generate = await post('flywheel/reports/generate', GENERATE)

    expect(gate).toMatchObject({ status: 200, body: { available: false, reason: 'missing' } })
    expect(gate.body.message).not.toBe('')
    expect([...reads, merge, generate].map(answer => answer.status)).toEqual(Array.from({ length: FLYWHEEL_READS.length + 2 }, () => 404))
    expect(merge.body).toMatchObject({ error: { code: 'not_found', message: expect.stringContaining('the flywheel is not available') } })
  })

  it('config/flywheel says available and flywheel/agents answers when the database is migrated', async () => {
    const { ctx, get } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const gate = await get('config/flywheel')
    const agents = await get('flywheel/agents')

    expect(gate).toEqual({ status: 200, body: { available: true } })
    expect(agents).toMatchObject({ status: 200, body: { agents: [{ agentId: 'alpha' }] } })
  })

  it('flywheel/agents answers without a restart when a scoring process makes the database after the Studio started', async () => {
    const { file, get } = await studioFlywheelFixture({ store: { migrate: false, probeIntervalMs: 100 } })
    expect(await get('flywheel/agents')).toMatchObject({ status: 404 })

    const scoring = await scoringProcessHost(file)
    await syncFlywheelAgent(scoring)

    await vi.waitFor(async () => { expect(await get('config/flywheel')).toEqual({ status: 200, body: { available: true } }) }, { timeout: 10_000, interval: 100 })
    expect(await get('flywheel/agents')).toMatchObject({ status: 200, body: { agents: [{ agentId: 'alpha', evaluationEnabled: true }] } })
  })
})

describe('the roles of flywheel/*', () => {
  it('a viewer reads every flywheel GET and is refused both POSTs', async () => {
    const { ctx, get, post } = await studioFlywheelFixture()
    await syncFlywheelAgent(ctx)

    const reads = await Promise.all(FLYWHEEL_READS.map(async path => ({ path, status: (await get(path)).status })))
    const merge = await post('flywheel/demands/merge', MERGE, 'viewer')
    const generate = await post('flywheel/reports/generate', GENERATE, 'viewer')

    expect(reads).toEqual(FLYWHEEL_READS.map(path => ({ path, status: 200 })))
    expect(merge).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } })
    expect(generate).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } })
  })

  it('a signed-out caller is refused config/flywheel and the flywheel endpoints', async () => {
    const { studio } = await studioFlywheelFixture()

    const gate = await studio.call('GET', 'config/flywheel')
    const agents = await studio.call('GET', 'flywheel/agents')

    expect(gate.status).toBe(401)
    expect(agents.status).toBe(401)
  })
})
