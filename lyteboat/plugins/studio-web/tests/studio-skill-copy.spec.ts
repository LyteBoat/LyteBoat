import { expect, test } from 'vitest'
import { studioSkillInvokers, studioSkillPolicy, studioSkillRoutingText, studioSkillUpdatedText } from '../src/client/studio-skill-copy.ts'

test.each([
  [true, true, 'auto', '模型和用户'],
  [true, false, 'auto', '模型'],
  [false, true, 'manual', '用户'],
  [false, false, 'off', '都不能'],
] as const)('a skill the model may (%s) and the user may (%s) invoke reads %s', (modelInvocable, userInvocable, policy, invokers) => {
  expect(studioSkillPolicy({ modelInvocable, userInvocable })).toBe(policy)
  expect(studioSkillInvokers({ modelInvocable, userInvocable })).toBe(invokers)
})

test('the routing line names the router\'s own model, and nothing when it uses the agent\'s', () => {
  expect(studioSkillRoutingText({ mode: 'dynamic', provider: 'demo', model: 'router-1' })).toBe('路由：模型按描述挑选 · demo/router-1')
  expect(studioSkillRoutingText({ mode: 'dynamic', model: 'router-1' })).toBe('路由：模型按描述挑选 · router-1')
  expect(studioSkillRoutingText({ mode: 'full' })).toBe('路由：全部载入')
})

test('an update time is written in full, padded', () => {
  expect(studioSkillUpdatedText(new Date(2026, 0, 2, 3, 4, 5).getTime())).toBe('2026-01-02 03:04:05')
})
