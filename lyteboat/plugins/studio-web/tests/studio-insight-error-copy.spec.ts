import { expect, test } from 'vitest'
import { studioInsightGenerateErrorText, studioInsightMergeErrorText } from '../src/client/studio-insight-error-copy.ts'

test('a refused merge says the demand is gone when it was not found, and that the target cannot take it on a conflict', () => {
  expect(studioInsightMergeErrorText('not_found', 'no such candidate')).toBe('这个新需求不存在或已合并')
  expect(studioInsightMergeErrorText('conflict', 'invalid target')).toBe('不能并入选中的目标，请换一个再试')
})

test('a merge that failed for any other reason shows the error\'s own message', () => {
  expect(studioInsightMergeErrorText('forbidden', 'editors only')).toBe('editors only')
  expect(studioInsightMergeErrorText('unreachable', 'the Studio did not answer: offline')).toBe('the Studio did not answer: offline')
  expect(studioInsightMergeErrorText(undefined, 'boom')).toBe('boom')
})

test('a refused report says the scoring service is not running when no scoring process serves the agent', () => {
  expect(studioInsightGenerateErrorText('precondition_failed', 'no worker serves helpdesk')).toBe('评分服务没有运行')
})

test('a report refused as a conflict has no words: the page reads the day again', () => {
  expect(studioInsightGenerateErrorText('conflict', 'stale revision')).toBeNull()
})

test('a report that failed to start for any other reason shows the error\'s own message', () => {
  expect(studioInsightGenerateErrorText('invalid_request', 'malformed day')).toBe('malformed day')
  expect(studioInsightGenerateErrorText(undefined, 'boom')).toBe('boom')
})
