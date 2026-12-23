/**
 * The Studio's percentile, checked against answers the original Studio's own
 * function generated (`fixtures/percentiles.json`).
 * @module @lyteboat/studio-api/studio-percentile.spec
 */

import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { studioPercentile } from '../src/studio-percentile.ts'

interface GoldenPercentiles {
  percentiles: { values: number[]; p: number; result: number | null }[]
}

test('studioPercentile takes nearest-rank percentiles as the original does', () => {
  const golden = JSON.parse(readFileSync(new URL('./fixtures/percentiles.json', import.meta.url), 'utf8')) as GoldenPercentiles

  expect(golden.percentiles.map(({ values, p }) => studioPercentile(values, p))).toEqual(golden.percentiles.map(({ result }) => result))
})
