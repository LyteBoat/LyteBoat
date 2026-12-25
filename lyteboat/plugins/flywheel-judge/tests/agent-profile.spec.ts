/**
 * Reading an agent's diagnosis file through the judge: no file, a valid one,
 * one that does not parse, and one with a misspelt key.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { FLYWHEEL_AGENT_PROFILE_FILE } from '@lyteboat/contracts/flywheel'
import FlywheelJudgeService from '@lyteboat/flywheel-judge'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'

async function judgeHost(): Promise<Context> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(FlywheelJudgeService)
  return ctx
}

function agentDirWith(profileText: string | undefined): string {
  const agentDir = join(lyteboatTempDir('flywheel-judge-profile'), 'helpdesk')
  mkdirSync(agentDir)
  if (profileText !== undefined) writeFileSync(join(agentDir, FLYWHEEL_AGENT_PROFILE_FILE), profileText)
  return agentDir
}

describe('ctx.flywheelJudge.readAgentProfile', () => {
  test('an agent has no profile when its directory holds no diagnosis file', async () => {
    const ctx = await judgeHost()

    expect(ctx.flywheelJudge.readAgentProfile(agentDirWith(undefined))).toBeUndefined()
  })

  test('the profile is read whole when the file is valid', async () => {
    const ctx = await judgeHost()
    const agentDir = agentDirWith([
      'intakeScope: 只受理会议室和工位的预订',
      'diagnosisRules: |',
      '  不透露其他同事的日程。',
      'handoffs:',
      '  - key: it-desk',
      '    label: IT 服务台',
      '    keywords: [IT 服务台, 报修]',
      '',
    ].join('\n'))

    expect(ctx.flywheelJudge.readAgentProfile(agentDir)).toEqual({
      intakeScope: '只受理会议室和工位的预订',
      diagnosisRules: '不透露其他同事的日程。\n',
      handoffs: [{ key: 'it-desk', label: 'IT 服务台', keywords: ['IT 服务台', '报修'] }],
    })
  })

  test('a file with only some keys is a profile when the rest are left out', async () => {
    const ctx = await judgeHost()

    expect(ctx.flywheelJudge.readAgentProfile(agentDirWith('intakeScope: 只受理预订\n'))).toEqual({ intakeScope: '只受理预订' })
  })

  test('reading throws and names the file when a key is misspelt', async () => {
    const ctx = await judgeHost()
    const agentDir = agentDirWith('intakeScop: 只受理预订\n')

    expect(() => ctx.flywheelJudge.readAgentProfile(agentDir)).toThrow(join(agentDir, FLYWHEEL_AGENT_PROFILE_FILE))
    expect(() => ctx.flywheelJudge.readAgentProfile(agentDir)).toThrow(/intakeScop/u)
  })

  test('reading throws and names the file when a handoff has no keywords', async () => {
    const ctx = await judgeHost()
    const agentDir = agentDirWith('handoffs:\n  - key: it-desk\n    label: IT 服务台\n    keywords: []\n')

    expect(() => ctx.flywheelJudge.readAgentProfile(agentDir)).toThrow(/diagnosis\.yml is not a diagnosis file: handoffs\.0\.keywords/u)
  })

  test('reading throws and names the file when the YAML does not parse', async () => {
    const ctx = await judgeHost()
    const agentDir = agentDirWith('intakeScope: [unclosed\n')

    expect(() => ctx.flywheelJudge.readAgentProfile(agentDir)).toThrow(/diagnosis\.yml does not parse/u)
  })
})
