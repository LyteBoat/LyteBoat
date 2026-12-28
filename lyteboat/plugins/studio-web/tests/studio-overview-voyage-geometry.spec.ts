import { describe, expect, test } from 'vitest'
import {
  studioBoatKeyframes, studioVoyagePath, studioVoyagePoint, studioVoyagePortPlace, studioVoyageRiver, studioVoyageShare, studioVoyageStretches,
} from '../src/client/studio-overview-voyage-geometry.ts'

describe('the river', () => {
  test('runs from its first bend to its last, stretched sideways with the width', () => {
    const river = studioVoyageRiver(720)

    expect(studioVoyagePoint(river, 0)).toEqual({ x: 55, y: 214 })
    const mouth = studioVoyagePoint(river, 1)
    expect(mouth.x).toBeCloseTo(668)
    expect(mouth.y).toBeCloseTo(105)
  })

  test('a share past an end is that end', () => {
    const river = studioVoyageRiver(1440)

    expect(studioVoyagePoint(river, -1)).toEqual(studioVoyagePoint(river, 0))
    expect(studioVoyagePoint(river, 2)).toEqual(studioVoyagePoint(river, 1))
  })

  test('a place of the drawing keeps its height and its proportional x at another width', () => {
    const [design, narrow] = [studioVoyageRiver(1440), studioVoyageRiver(1080)]

    const drawn = studioVoyagePoint(design, 0.536)
    const placed = studioVoyagePoint(narrow, studioVoyageShare(narrow, 0.536))

    expect(placed.x).toBeCloseTo(drawn.x * 0.75, 6)
    expect(placed.y).toBeCloseTo(drawn.y, 6)
  })

  test('a stretch\'s path begins and ends at its shares', () => {
    const river = studioVoyageRiver(1440)

    const points = studioVoyagePath(river, 0, 0.01).slice(1).split('L')

    expect(points).toHaveLength(9)
    expect(points[0]).toBe('110.0 214.0')
  })
})

test('the boat\'s keyframes turn it where the river doubles back, and leave it heading right', () => {
  const rules = studioBoatKeyframes(studioVoyageRiver(1440))

  const [size = '', heading = ''] = rules.split('@keyframes overview-boat-heading')
  expect(size.match(/%\{/gu)).toHaveLength(49)
  expect([...heading.matchAll(/scaleX\((-?1)\)/gu)].map(([, turn]) => turn)).toEqual(['1', '-1', '1', '1'])
})

test('a boat starts at the size nano draws it', () => {
  expect(studioBoatKeyframes(studioVoyageRiver(1440))).toMatch(/^@keyframes overview-boat-size\{0\.00%\{transform:scale\(0\.867\)/u)
})

describe('the ports', () => {
  test('lie along the river in the order evals, agents, 飞轮, 业务洞察, where the drawing has them', () => {
    const river = studioVoyageRiver(1440)

    const [evals, agents, flywheel, insight] = (['evals', 'agents', 'flywheel', 'insight'] as const).map(portId => studioVoyagePortPlace(river, portId))

    expect([evals?.share, agents?.share, flywheel?.share, insight?.share]).toEqual([0.116, 0.536, 0.791, 0.872])
    expect(insight).toMatchObject(studioVoyagePoint(river, 0.872))
    expect((insight?.x ?? 0) > (evals?.x ?? 0)).toBe(true)
  })

  test('keep their height and their proportional x at another width', () => {
    const [design, narrow] = [studioVoyageRiver(1440), studioVoyageRiver(1080)]

    const drawn = studioVoyagePortPlace(design, 'insight')
    const placed = studioVoyagePortPlace(narrow, 'insight')

    expect(placed.x).toBeCloseTo(drawn.x * 0.75, 6)
    expect(placed.y).toBeCloseTo(drawn.y, 6)
  })

  test('cut the river into a stretch more than there are ports, from its spring to its mouth', () => {
    expect(studioVoyageStretches([0.1, 0.5, 0.9])).toEqual([{ from: 0, to: 0.1 }, { from: 0.1, to: 0.5 }, { from: 0.5, to: 0.9 }, { from: 0.9, to: 1 }])
    expect(studioVoyageStretches([0.1, 0.5])).toHaveLength(3)
    expect(studioVoyageStretches([])).toEqual([{ from: 0, to: 1 }])
  })
})
