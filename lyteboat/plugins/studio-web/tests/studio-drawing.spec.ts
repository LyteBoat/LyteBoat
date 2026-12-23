/**
 * What both overview drawings are measured with: the curve through the
 * bends of a river, and the labels cut to the room they have.
 * @module @lyteboat/studio-web/studio-drawing.spec
 */

import { expect, test } from 'vitest'
import { studioDrawingCurve, type StudioDrawingPoint } from '../src/client/studio-drawing-curve.ts'
import { studioDrawingCount, studioDrawingFitText, studioDrawingTextWidth } from '../src/client/studio-drawing-text.ts'

test('studioDrawingCurve passes through every bend and ends at the last one', () => {
  const bends: StudioDrawingPoint[] = [[0, 0], [10, 40], [20, 10]]

  const curve = studioDrawingCurve(bends, 4)

  expect(curve).toHaveLength(9)
  expect([curve[0], curve[4], curve[8]]).toEqual(bends)
})

test('studioDrawingCurve is the one bend when there is only one', () => {
  expect(studioDrawingCurve([[3, 5]], 4)).toEqual([[3, 5]])
})

test('studioDrawingCount groups the thousands', () => {
  expect(studioDrawingCount(12_345)).toBe('12,345')
})

test('studioDrawingFitText keeps a text that fits and cuts a wider one with an ellipsis', () => {
  expect(studioDrawingTextWidth('查ab', 10)).toBe(22)
  expect(studioDrawingFitText('查ab', 10, 22)).toBe('查ab')
  expect(studioDrawingFitText('查询余额', 10, 35)).toBe('查询…')
})
