import { describe, expect, test } from 'vitest'
import type { StudioFleetAgentTurns } from '@lyteboat/contracts/studio'
import { studioRiverBandCourse, studioRiverBandPath, studioRiverLayout } from '../src/client/studio-overview-river-layout.ts'
import { studioRiverModel } from '../src/client/studio-overview-river-model.ts'

const DAYS = '?day=2026-12-21&from=2026-12-15'

const fleetAgent = (agentId: string, skills: Record<string, number>, unskilled = 0): StudioFleetAgentTurns => ({
  agentId,
  turnCount: Object.values(skills).reduce((total, count) => total + count, unskilled),
  skills: [
    ...Object.entries(skills).map(([skillId, turnCount]) => ({ skillId, turnCount })),
    ...unskilled > 0 ? [{ skillId: null, turnCount: unskilled }] : [],
  ],
})
const eightSkills = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`skill-${String(index)}`, 10 - index]))
const modelOf = (fleet: StudioFleetAgentTurns[]) => studioRiverModel(fleet, agentId => agentId.toUpperCase(), DAYS)

describe('the river\'s rows', () => {
  test('are the agents and their skills, the busiest first, the turns without a skill under 其他', () => {
    const { agents, turnCount } = modelOf([fleetAgent('quiet', { chat: 2 }), fleetAgent('order desk', { track: 3, refund: 5 }, 9)])

    expect(turnCount).toBe(19)
    expect(agents.map(agent => [agent.label, agent.turnCount, agent.to])).toEqual([
      ['ORDER DESK', 17, `/agents/order%20desk/overview${DAYS}`],
      ['QUIET', 2, `/agents/quiet/overview${DAYS}`],
    ])
    expect(agents[0]?.skills.map(skill => [skill.label, skill.turnCount, skill.to])).toEqual([
      ['refund', 5, '/agents/order%20desk/skills?skill=refund'],
      ['track', 3, '/agents/order%20desk/skills?skill=track'],
      ['其他', 9, `/agents/order%20desk/overview${DAYS}`],
    ])
  })

  test('carry a skill\'s failing tool, which 其他 does not', () => {
    const toolErrors = { toolName: 'query_order', callCount: 20, errorCount: 6 }

    const [agent] = modelOf([{ agentId: 'a', turnCount: 4, skills: [{ skillId: 'track', turnCount: 3, toolErrors }, { skillId: null, turnCount: 1 }] }]).agents

    expect(agent?.skills.map(skill => skill.toolErrors)).toEqual([toolErrors, null])
  })

  test('keep to seven skills an agent, 其他 included, when there are three agents or fewer', () => {
    const [agent] = modelOf([fleetAgent('a', eightSkills)]).agents

    expect(agent?.skills.map(skill => skill.label)).toEqual(['skill-0', 'skill-1', 'skill-2', 'skill-3', 'skill-4', 'skill-5', '其他'])
    expect(agent?.skills.at(-1)?.turnCount).toBe(4 + 3)
  })

  test('count 其他 among the seven when some turns had no skill, and order equal counts by name', () => {
    const [agent] = modelOf([fleetAgent('a', Object.fromEntries([6, 5, 4, 3, 2, 1, 0].map(index => [`skill-${String(index)}`, 1])), 2)]).agents

    expect(agent?.skills.map(skill => [skill.label, skill.turnCount])).toEqual([...[0, 1, 2, 3, 4, 5].map(index => [`skill-${String(index)}`, 1]), ['其他', 3]])
  })

  test('name three skills an agent when there are more than three agents', () => {
    const { agents } = modelOf(['a', 'b', 'c', 'd'].map(agentId => fleetAgent(agentId, eightSkills)))

    expect(agents.map(agent => agent.skills.length)).toEqual([4, 4, 4, 4])
  })

  test('merge the agents after the sixth when there are more than seven', () => {
    const { agents, turnCount } = modelOf(Array.from({ length: 9 }, (_, index) => fleetAgent(`a${String(index)}`, { chat: 20 - index })))

    expect(agents).toHaveLength(7)
    expect(agents.at(-1)).toMatchObject({ label: '其他', to: `/agents${DAYS}`, turnCount: 14 + 13 + 12, skills: [{ label: '3 个智能体' }] })
    expect(turnCount).toBe(144)
  })
})

describe('the river\'s layout', () => {
  test('gives a turn the same height everywhere and stacks an agent\'s bands on its bar', () => {
    const layout = studioRiverLayout(modelOf([fleetAgent('a', { track: 30, refund: 10 })]), 1440)
    const [agent] = layout.agents
    const [track, refund] = layout.bands

    expect(agent?.height).toBe(240)
    expect(track?.from).toEqual({ x: 180, y: agent?.y, height: 180 })
    expect(refund?.from).toEqual({ x: 180, y: (agent?.y ?? 0) + 180, height: 60 })
    expect(refund?.to.height).toBe(60)
  })

  test('caps the bands\' height when there are many turns', () => {
    const layout = studioRiverLayout(modelOf([fleetAgent('a', { track: 50_000 })]), 1440)

    expect(layout.agents[0]?.height).toBeCloseTo(264)
  })

  test('keeps the output box inside the drawing, however full the river is', () => {
    const outputs = [1, 20, 45, 5_000].map((turnCount) => {
      const { output, height } = studioRiverLayout(modelOf([fleetAgent('a', { track: turnCount })]), 1440)
      return { top: output.y, room: height - (output.y + output.height) }
    })

    expect(outputs.every(({ top, room }) => top >= 52 + 256 && room >= 20)).toBe(true)
  })

  test('has the columns and heights of nano\'s drawing', () => {
    const seven = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`skill-${String(index)}`, 1]))
    const few = studioRiverLayout(modelOf(['a', 'b', 'c'].map(agentId => fleetAgent(agentId, seven))), 1440)
    const crowded = studioRiverLayout(modelOf(['a', 'b', 'c', 'd'].map(agentId => fleetAgent(agentId, { track: 1000 }))), 1440)
    const single = studioRiverLayout(modelOf([fleetAgent('a', { track: 5000 })]), 1440)

    expect([few.columns, few.height, few.output.y]).toMatchInlineSnapshot(`
      [
        {
          "agent": 170,
          "output": 1130,
          "skill": 440,
        },
        568,
        345,
      ]
    `)
    expect([crowded.agents.map(agent => agent.height), crowded.height]).toEqual([[120, 120, 120, 120], 632])
    expect(single.height).toBe(416)
  })

  test('places an agent without turns, without a band', () => {
    const layout = studioRiverLayout(modelOf([fleetAgent('a', {}), fleetAgent('b', { track: 1 })]), 1080)

    expect(layout.bands.map(band => band.key)).toEqual(['b/track'])
    expect(layout.agents.map(agent => agent.height)).toEqual([6, 0])
  })
})

describe('a band', () => {
  const band = { key: 'a/track', from: { x: 0, y: 0, height: 10 }, to: { x: 100, y: 50, height: 10 } }

  test('is outlined from bar to bar', () => {
    expect(studioRiverBandPath(band)).toBe('M0 0.0C50 0.0 50 50.0 100 50.0V60.0C50 60.0 50 10.0 0 10.0z')
  })

  test('its course runs along its middle, from the share asked for', () => {
    expect(studioRiverBandCourse(band, 0)).toBe('M0.0 5.0C50.0 5.0 50.0 55.0 100.0 55.0')
    expect(studioRiverBandCourse(band, 0.5)).toBe('M50.0 30.0C62.5 42.5 75.0 55.0 100.0 55.0')
  })
})
