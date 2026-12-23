import { expect, test } from 'vitest'
import type { StudioSkillDiagnosticsAnswer } from '@lyteboat/contracts/studio'
import { studioWordedSkillFindings } from '../src/client/studio-skill-finding-copy.ts'

function reportOf(findings: StudioSkillDiagnosticsAnswer['findings']): StudioSkillDiagnosticsAnswer {
  return { skill: 'refund-request', generatedAt: 0, requiredTools: ['query_order', 'create_refund'], routing: 'dynamic', findings }
}

test('a failed tool rule names its tools and how to fix them', () => {
  const [finding] = studioWordedSkillFindings(reportOf([{ rule: 'required-tools-registered', level: 'error', passed: false, tools: ['create_refund'] }]))

  expect(finding).toMatchObject({ label: '要求的工具已注册', message: expect.stringContaining('create_refund'), evidence: 'create_refund', suggestion: expect.any(String) })
})

test('metadata that does not parse shows why', () => {
  const [finding] = studioWordedSkillFindings(reportOf([{ rule: 'metadata-valid', level: 'error', passed: false, tools: [], problem: 'requiredTools: expected array' }]))

  expect(finding).toMatchObject({ message: 'requiredTools: expected array', evidence: 'requiredTools: expected array' })
})

test('a passed rule has no evidence and no fix', () => {
  const [finding] = studioWordedSkillFindings(reportOf([{ rule: 'required-tools-registered', level: 'error', passed: true, tools: [] }]))

  expect(finding?.message).toBe('2 个要求的工具都已注册。')
  expect(finding).not.toHaveProperty('evidence')
  expect(finding).not.toHaveProperty('suggestion')
})
