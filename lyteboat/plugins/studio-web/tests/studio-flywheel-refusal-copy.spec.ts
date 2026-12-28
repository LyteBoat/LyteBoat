import { expect, test } from 'vitest'
import { studioFlywheelRefusalText } from '../src/client/studio-flywheel-refusal-copy.ts'

test('a refused write says the scoring service is not running when its precondition failed', () => {
  expect(studioFlywheelRefusalText('review', 'precondition_failed', 'flywheel is not served')).toBe('评分服务没有运行')
  expect(studioFlywheelRefusalText('recheck', 'precondition_failed', 'flywheel is not served')).toBe('评分服务没有运行')
})

test('a refused write says in its own words what a conflict means for it', () => {
  const texts = (['review', 'recheck', 'issues', 'reviewCancel', 'reviewDelete'] as const).map(write => studioFlywheelRefusalText(write, 'conflict', 'conflict'))

  expect(new Set(texts).size).toBe(5)
  expect(texts.every(text => text !== 'conflict')).toBe(true)
  expect(studioFlywheelRefusalText('reviewDelete', 'conflict', 'conflict')).toBe('评审还在运行，先取消再删除')
})

test('a refused write shows the error\'s own message when the page has no words for the refusal', () => {
  expect(studioFlywheelRefusalText('issues', 'not_found', 'no such issue')).toBe('no such issue')
  expect(studioFlywheelRefusalText('issues', 'unreachable', 'the Studio did not answer')).toBe('the Studio did not answer')
  expect(studioFlywheelRefusalText('issues', undefined, 'boom')).toBe('boom')
})
