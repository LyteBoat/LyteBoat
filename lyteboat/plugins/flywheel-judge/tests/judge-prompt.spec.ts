/**
 * The prompt's own consistency: the example it shows passes the validation
 * its output is held to, and the text names every attribution category.
 */
import { expect, test } from 'vitest'
import { FLYWHEEL_ATTRIBUTIONS } from '@lyteboat/contracts/flywheel'
import { readFlywheelTurnOutput } from '../src/judge-output.ts'
import { FLYWHEEL_JUDGE_OUTPUT_EXAMPLE, flywheelTurnSystemPrompt } from '../src/judge-prompt.ts'

test('the prompt\'s example output passes validation when read as a model\'s answer', () => {
  const reading = readFlywheelTurnOutput(JSON.stringify(FLYWHEEL_JUDGE_OUTPUT_EXAMPLE), { capabilityNames: new Set(['会议室预订']), itemSeqs: new Set([8]), callIds: new Set(), dropUnknown: false })

  expect(reading).toMatchObject({ ok: true, judged: { boundary: 'in_scope', clarification: { capability: '会议室预订', gap: '缺少日期和人数' } } })
})

test('the system prompt lists every attribution category and leaves the boundary section out when the agent has no profile', () => {
  const system = flywheelTurnSystemPrompt('', '## 能力目录')

  for (const category of FLYWHEEL_ATTRIBUTIONS) expect(system).toContain(`| ${category} |`)
  expect(system).not.toContain('## Agent 定位与服务边界')
  expect(system).toContain(JSON.stringify(FLYWHEEL_JUDGE_OUTPUT_EXAMPLE))
})
