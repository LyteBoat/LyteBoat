/**
 * What a page shows while its parts arrive.
 * @module @lyteboat/studio-web/studio-load-state.spec
 */

import { expect, test } from 'vitest'
import { studioPartsShown } from '../src/client/studio-load-state.ts'

test('studioPartsShown shows each part as it arrives on the first visit, and another period only once all of it is in', () => {
  const shown = (current: string[], next: string[]): string[] => studioPartsShown(current, next, parts => parts.length === 2)

  expect(shown([], ['old fleet'])).toEqual(['old fleet'])
  expect(shown(['old fleet', 'old evals'], ['new fleet'])).toEqual(['old fleet', 'old evals'])
  expect(shown(['old fleet', 'old evals'], ['new fleet', 'new evals'])).toEqual(['new fleet', 'new evals'])
})
