import { describe, expect, test } from 'vitest'
import type { StudioFleetAgentTurns } from '@lyteboat/contracts/studio'
import type { StudioFlywheelFleetSummary } from '@lyteboat/contracts/studio-flywheel'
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

type JudgedCounts = readonly [scoredCount: number, lowCount: number]

/** An agent as the flywheel's fleet summary lists it: per skill id, how many turns have a score and how many of those are low; `general` is the turns it counts under no skill. */
const judgedAgent = (agentId: string, skills: Record<string, JudgedCounts>, general: JudgedCounts = [0, 0]): StudioFlywheelFleetSummary['agents'][number] => {
  const rows = [
    ...Object.entries(skills).map(([skill, [scoredCount, lowCount]]) => ({ skill, name: skill, turnCount: scoredCount, scoredCount, lowCount })),
    ...general[0] > 0 ? [{ name: '通用回答', turnCount: general[0], scoredCount: general[0], lowCount: general[1] }] : [],
  ]
  const sum = (pick: (row: typeof rows[number]) => number): number => rows.reduce((total, row) => total + pick(row), 0)
  return { agentId, turnCount: sum(row => row.turnCount), scoreSum: sum(row => row.scoredCount) * 4, scoredCount: sum(row => row.scoredCount), lowCount: sum(row => row.lowCount), newDemandCount: 0, skills: rows, evaluationEnabled: true, issues: null }
}
const summaryOf = (...agents: StudioFlywheelFleetSummary['agents']): StudioFlywheelFleetSummary => ({ fromDay: '2026-12-15', toDay: '2026-12-21', userCount: 3, agents })
const scoredModelOf = (fleet: StudioFleetAgentTurns[], summary: StudioFlywheelFleetSummary) => studioRiverModel(fleet, agentId => agentId.toUpperCase(), DAYS, summary)
const splitOf = (model: ReturnType<typeof scoredModelOf>, agentIndex = 0) =>
  model.agents[agentIndex]?.skills.map(skill => [skill.label, skill.turnCount, skill.lowCount, skill.unscoredCount])

describe('the river\'s rows with the flywheel\'s scores', () => {
  test('split a skill\'s turns into low, good, and not scored, the skill with the most low turns first', () => {
    const model = scoredModelOf(
      [fleetAgent('desk', { refund: 5, track: 3 }, 2)],
      summaryOf(judgedAgent('desk', { refund: [4, 1], track: [3, 2] }, [1, 0])),
    )

    expect(splitOf(model)).toEqual([['track', 3, 2, 0], ['refund', 5, 1, 1], ['其他', 2, 0, 1]])
    expect(model.turnCount).toBe(10)
    expect(model.scores).toMatchObject({ goodCount: 5, lowCount: 3, unscoredCount: 2 })
  })

  test('show a skill and an agent the flywheel has not judged as not scored, at the metrics\' turn counts', () => {
    const model = scoredModelOf(
      [fleetAgent('desk', { refund: 5, track: 3 }), fleetAgent('guide', { tour: 2 })],
      summaryOf(judgedAgent('desk', { refund: [5, 0] })),
    )

    expect(splitOf(model)).toEqual([['refund', 5, 0, 0], ['track', 3, 0, 3]])
    expect(splitOf(model, 1)).toEqual([['tour', 2, 0, 2]])
    expect(model.scores).toMatchObject({ goodCount: 5, lowCount: 0, unscoredCount: 5 })
  })

  test('leave out the scores a skill has beyond its turns', () => {
    const model = scoredModelOf([fleetAgent('desk', { refund: 2 })], summaryOf(judgedAgent('desk', { refund: [6, 5] })))

    expect(splitOf(model)).toEqual([['refund', 2, 2, 0]])
    expect(model.scores).toMatchObject({ goodCount: 0, lowCount: 2, unscoredCount: 0 })
  })

  test('count what the flywheel judged under no skill, or under one without a row, among the turns without a skill', () => {
    const model = scoredModelOf([fleetAgent('desk', { refund: 2 }, 6)], summaryOf(judgedAgent('desk', { gone: [2, 1] }, [3, 1])))

    expect(splitOf(model)).toEqual([['refund', 2, 0, 2], ['其他', 6, 2, 1]])
  })

  test('add up the splits of the skills merged into 其他 and of the agents merged after the sixth', () => {
    const [crowded] = scoredModelOf(
      ['a', 'b', 'c', 'd'].map(agentId => fleetAgent(agentId, eightSkills)),
      summaryOf(judgedAgent('a', Object.fromEntries(Object.keys(eightSkills).map(skillId => [skillId, [2, 1] as const])))),
    ).agents
    const merged = scoredModelOf(
      Array.from({ length: 9 }, (_, index) => fleetAgent(`a${String(index)}`, { chat: 20 - index })),
      summaryOf(judgedAgent('a7', { chat: [10, 4] }), judgedAgent('a8', { chat: [12, 1] })),
    )

    expect(crowded?.skills.at(-1)).toMatchObject({ label: '其他', turnCount: 7 + 6 + 5 + 4 + 3, lowCount: 5, unscoredCount: 25 - 10 })
    expect(merged.agents.at(-1)?.skills).toMatchObject([{ label: '3 个智能体', turnCount: 14 + 13 + 12, lowCount: 5, unscoredCount: 14 + 3 }])
    expect(merged.scores).toMatchObject({ goodCount: 17, lowCount: 5, unscoredCount: 144 - 22 })
  })

  test('lead from a judged agent\'s skills to its 能力雷达 on the same days, and from the good turns to the agent with the most of them', () => {
    const model = scoredModelOf(
      [fleetAgent('order desk', { refund: 5 }, 1), fleetAgent('guide', { tour: 2 }), fleetAgent('quiet', { chat: 1 })],
      summaryOf(judgedAgent('guide', { tour: [2, 0] }), judgedAgent('order desk', { refund: [5, 4] }), judgedAgent('quiet', {})),
    )

    expect(model.agents.map(agent => [agent.to, ...agent.skills.map(skill => skill.to)])).toEqual([
      [`/agents/order%20desk/overview${DAYS}`, `/business/order%20desk/radar${DAYS}`, `/business/order%20desk/radar${DAYS}`],
      [`/agents/guide/overview${DAYS}`, `/business/guide/radar${DAYS}`],
      [`/agents/quiet/overview${DAYS}`, '/agents/quiet/skills?skill=chat'],
    ])
    expect(model.scores?.goodTo).toBe(`/business/guide/overview${DAYS}`)
    expect(model.scores?.lowTo).toBe(`/rsi/order%20desk/turns${DAYS}&quality=low`)
  })

  test('lead from the good turns to 业务洞察 itself and from the low ones to 飞轮 itself when the flywheel knows no agent', () => {
    expect(scoredModelOf([fleetAgent('desk', { refund: 5 })], summaryOf()).scores).toEqual({ goodCount: 0, lowCount: 0, unscoredCount: 5, goodTo: '/business', lowTo: '/rsi' })
  })

  test('are today\'s rows without a summary: no scores, every turn not scored', () => {
    const model = modelOf([fleetAgent('desk', { refund: 5 }, 1)])

    expect(model.scores).toBeNull()
    expect(splitOf(model)).toEqual([['refund', 5, 0, 5], ['其他', 1, 0, 1]])
    expect(model.agents[0]?.skills.map(skill => skill.to)).toEqual(['/agents/desk/skills?skill=refund', `/agents/desk/overview${DAYS}`])
  })
})

describe('the river\'s layout with scores', () => {
  const model = scoredModelOf(
    [fleetAgent('desk', { refund: 20, track: 12 }, 8)],
    summaryOf(judgedAgent('desk', { refund: [16, 4], track: [12, 6] }, [2, 0])),
  )
  const layout = studioRiverLayout(model, 1440)

  test('has a score column between the skills and the outputs, each score as high as its turns', () => {
    expect(model.scores).toMatchObject({ goodCount: 20, lowCount: 10, unscoredCount: 10 })
    expect(layout.columns).toEqual({ agent: 170, skill: 440, output: 1130 })
    expect(layout.scores?.x).toBe(880)
    expect([layout.scores?.good.height, layout.scores?.low.height, layout.scores?.unscored.height]).toEqual([120, 60, 60])
    expect(layout.agents[0]?.skills.map(skill => skill.lowHeight)).toEqual([36, 24, 0])
  })

  test('stacks the three scores from the top, apart, and inside the drawing', () => {
    const { good, low, unscored } = layout.scores ?? { good: { y: 0, height: 0 }, low: { y: 0, height: 0 }, unscored: { y: 0, height: 0 } }

    expect(good.y).toBeGreaterThanOrEqual(52)
    expect(low.y - (good.y + good.height)).toBeGreaterThanOrEqual(20)
    expect(unscored.y - (low.y + low.height)).toBeCloseTo(low.y - (good.y + good.height))
    expect(unscored.y + unscored.height).toBeLessThanOrEqual(layout.height - 20)
  })

  test('sends each skill\'s low turns from the top of its bar, then the good, then the not scored, and fills each score exactly', () => {
    const bands = layout.scores?.bands ?? []
    const [track] = layout.agents[0]?.skills ?? []

    expect(bands.map(band => [band.key, band.tone, band.from.height])).toEqual([
      ['desk/track/low', 'low', 36], ['desk/track/good', 'flow', 36],
      ['desk/refund/low', 'low', 24], ['desk/refund/good', 'flow', 72], ['desk/refund/unscored', 'unscored', 24],
      ['desk//good', 'flow', 12], ['desk//unscored', 'unscored', 36],
    ])
    expect(bands[0]?.from).toEqual({ x: 448, y: track?.y, height: 36 })
    expect(bands[1]?.from.y).toBe((track?.y ?? 0) + 36)
    expect(bands.filter(band => band.tone === 'low').map(band => band.to.y - (layout.scores?.low.y ?? 0))).toEqual([0, 36])
    expect(bands.every(band => band.to.x === 880 && band.to.height === band.from.height)).toBe(true)
  })

  test('puts 业务洞察 beside the good turns and the evals below it, with the good turns flowing into it', () => {
    const { insight, insightBand, good } = layout.scores ?? { insight: { y: 0, height: 0 }, insightBand: null, good: { y: 0, height: 0 } }

    expect(insight.y).toBeGreaterThanOrEqual(52 + 20)
    expect(layout.output.y).toBeGreaterThanOrEqual(insight.y + insight.height + 34)
    expect(layout.output.y + layout.output.height).toBeLessThanOrEqual(layout.height - 20)
    expect(insightBand).toEqual({ key: 'good', tone: 'flow', from: { x: 888, ...good }, to: { x: 1130, y: insight.y, height: 80 } })
  })

  test('puts 飞轮 between 业务洞察 and the evals, with the low turns flowing into the middle of it', () => {
    const { insight, flywheel, flywheelBand, low } = layout.scores ?? { insight: { y: 0, height: 0 }, flywheel: { y: 0, height: 0 }, flywheelBand: null, low: { y: 0, height: 0 } }

    expect(flywheel.y).toBeGreaterThanOrEqual(insight.y + insight.height + 34)
    expect(layout.output.y).toBe(flywheel.y + flywheel.height + 42)
    expect(flywheelBand).toEqual({ key: 'low', tone: 'low', from: { x: 888, ...low }, to: { x: 1130, y: flywheel.y + (flywheel.height - low.height) / 2, height: low.height } })
    expect(low.height).toBeLessThanOrEqual(flywheel.height)
  })

  test('centers the one band when nothing is scored, and sends nothing to 业务洞察', () => {
    const unscoredLayout = studioRiverLayout(scoredModelOf([fleetAgent('desk', { refund: 10 })], summaryOf()), 1440)
    const { unscored, insightBand, bands } = unscoredLayout.scores ?? { unscored: { y: 0, height: 0 }, insightBand: undefined, bands: [] }

    expect(unscored.y + unscored.height / 2).toBeCloseTo(52 + (unscoredLayout.height - 20 - 52) / 2)
    expect(insightBand).toBeNull()
    expect(unscoredLayout.scores?.flywheelBand).toBeNull()
    expect(bands.map(band => band.tone)).toEqual(['unscored'])
  })

  test('has no score column, and the output box where it is today, without scores', () => {
    const plain = studioRiverLayout(modelOf([fleetAgent('desk', { refund: 20, track: 12 }, 8)]), 1440)

    expect(plain.scores).toBeNull()
    expect(plain.output.y).toBe(52 + 256)
    expect(plain.height).toBe(layout.height)
    expect(plain.agents.map(agent => [agent.y, agent.height])).toEqual(layout.agents.map(agent => [agent.y, agent.height]))
  })
})
