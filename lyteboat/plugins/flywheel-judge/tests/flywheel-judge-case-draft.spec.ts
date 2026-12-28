/**
 * The judge's eval case draft on scripted model outputs: what the model is
 * shown and asked, the draft a valid output makes, the outputs that are
 * refused and sent back once, and the failures of the call.
 */
import { describe, expect, test } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { LlmError, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { FLYWHEEL_CASE_DRAFT_PROMPT_VERSION, FLYWHEEL_RUBRIC_VERSION } from '@lyteboat/contracts/flywheel'
import type { FlywheelIssue, FlywheelJudgeCaseDraftOutcome, FlywheelJudgeCaseDraftRequest } from '@lyteboat/contracts/flywheel'
import FlywheelJudgeService from '@lyteboat/flywheel-judge'
import { MockAdapter, createLyteboatUnitHost, textResponse } from '@lyteboat/testkit'
import { readFlywheelCaseDraftOutput } from '../src/case-draft-output.ts'
import { FLYWHEEL_CASE_DRAFT_EXAMPLE, FLYWHEEL_CASE_DRAFT_REPAIR_SYSTEM, FLYWHEEL_CASE_DRAFT_SYSTEM } from '../src/case-draft-prompt.ts'
import { flywheelJudgeConfigSchema, type FlywheelJudgeConfig } from '../src/flywheel-judge-config.ts'
import { JUDGE_MODEL, turnMaterial } from './judged-turn-fixtures.ts'

const SKILLS = ['room-booking', 'desk-booking']
const TOOLS = ['book_room', 'list_rooms']

const ISSUE: FlywheelIssue = {
  id: 'a'.repeat(32),
  reviewId: 'b'.repeat(32),
  agentId: 'helpdesk',
  sessionId: 'session-1',
  turn: 3,
  askedAt: 1_000,
  judgeStatus: 'done',
  review: {
    route: 'quality', verdict: 'bad', score: 1.8,
    dimensions: [{ dimension: 'task_resolution', score: 1, rationale: '订了 3 号会议室，用户要的是 5 号。', evidence: ['已为你预订明天 14:00 的 3 号会议室'] }],
    failureCategory: 'tool_arguments', summary: '订错了会议室。', nextTurnSignal: 'negative', reusedEvaluation: false,
  },
  verdict: 'bad',
  score: 1.8,
  failureCategory: 'tool_arguments',
  confirmState: 'confirmed',
  rootCause: '技能没有要求先确认房间号',
  status: 'confirmed',
}

const VALID = { turns: [{ message: '你能做什么' }, { message: '帮我订明天下午的会议室' }], expect: { skill: 'room-booking', tools: { called: ['book_room'] }, outcome: 'completed' } }

/** The tokens `textResponse` reports for an output: 10 in, one out per character. */
const tokensOf = (output: string): number => 10 + output.length

async function judgeHost(adapter: MockAdapter, judgeConfig: Partial<FlywheelJudgeConfig> = {}): Promise<Context> {
  const ctx = await createLyteboatUnitHost(adapter)
  await ctx.plugin(FlywheelJudgeService, flywheelJudgeConfigSchema(judgeConfig))
  return ctx
}

function draft(ctx: Context, request: Partial<FlywheelJudgeCaseDraftRequest> = {}, signal: AbortSignal = AbortSignal.timeout(5_000)): Promise<FlywheelJudgeCaseDraftOutcome> {
  return ctx.flywheelJudge.draftEvalCase({ material: turnMaterial({ contextKeys: ['channel', 'member'] }), issue: ISSUE, skills: SKILLS, tools: TOOLS, model: JUDGE_MODEL, ...request }, signal)
}

/** Draft with a model that answers the outputs in order. */
async function draftFrom(outputs: unknown[], request: Partial<FlywheelJudgeCaseDraftRequest> = {}): Promise<{ outcome: FlywheelJudgeCaseDraftOutcome; adapter: MockAdapter; texts: string[] }> {
  const texts = outputs.map(output => typeof output === 'string' ? output : JSON.stringify(output))
  const adapter = new MockAdapter(texts.map(text => textResponse(text)))
  return { outcome: await draft(await judgeHost(adapter), request), adapter, texts }
}

function promptOf(request: GenerateOptions | undefined): Record<string, unknown> {
  const block = request?.messages[0]?.content[0]
  if (block?.type !== 'text') throw new Error('expected one text prompt')
  return JSON.parse(block.text) as Record<string, unknown>
}

describe('ctx.flywheelJudge.draftEvalCase: a valid output', () => {
  test('one call makes a draft with the model\'s questions and expectations, the turn\'s context keys, the stamp of what made it, and what the call cost', async () => {
    const { outcome, adapter, texts } = await draftFrom([VALID])

    expect(outcome).toEqual({
      ok: true,
      drafting: {
        draft: { contextKeys: ['channel', 'member'], turns: VALID.turns, expect: VALID.expect, writtenByModel: true },
        stamp: { model: 'mock/judge-1', rubricVersion: FLYWHEEL_RUBRIC_VERSION, promptVersion: FLYWHEEL_CASE_DRAFT_PROMPT_VERSION },
        modelCalls: 1,
        usedTokens: tokensOf(texts[0] ?? ''),
      },
    })
    expect(adapter.requests).toHaveLength(1)
  })

  test('the call carries the draft\'s system prompt, the judging model, and the draft\'s own output ceiling', async () => {
    const adapter = new MockAdapter([textResponse(JSON.stringify(VALID))])
    const ctx = await judgeHost(adapter, { caseDraftMaxOutputTokens: 777 })

    await draft(ctx)

    expect(adapter.requests[0]).toMatchObject({ provider: 'mock', model: 'judge-1', system: FLYWHEEL_CASE_DRAFT_SYSTEM, maxTokens: 777, temperature: 0 })
  })

  test('the model reads the turn, what the review and the person said went wrong, the names it may use, and the context\'s key names only', async () => {
    const { adapter } = await draftFrom([VALID], { issue: { ...ISSUE, categoryOverride: 'skill_selection' } })

    const prompt = promptOf(adapter.requests[0])

    expect(prompt).toMatchObject({
      issue: { verdict: 'bad', failure_category: 'skill_selection', summary: '订错了会议室。', dimensions: [{ dimension: 'task_resolution', score: 1, rationale: '订了 3 号会议室，用户要的是 5 号。' }], root_cause: '技能没有要求先确认房间号' },
      prior: [{ turn: 2, question: '你能做什么', answer: '我可以预订会议室。' }],
      turn: { active_skill: 'room-booking' },
      skills: SKILLS,
      tools: TOOLS,
      context_keys: ['channel', 'member'],
    })
    expect(adapter.requests[0]?.system).not.toContain('订错了会议室')
  })

  test('an issue whose review text is gone is drafted from its verdict and category', async () => {
    const { review: _purged, rootCause: _unwritten, ...kept } = ISSUE
    const { outcome, adapter } = await draftFrom([VALID], { issue: kept })

    expect(outcome.ok).toBe(true)
    expect(promptOf(adapter.requests[0]).issue).toEqual({ verdict: 'bad', failure_category: 'tool_arguments' })
  })

  test('an output inside a code fence is read, an earlier question without text is left out, and the questions are trimmed', async () => {
    const fenced = `好的：\n\`\`\`json\n${JSON.stringify({ turns: [{ message: '  ' }, { message: ' 帮我订明天下午的会议室 ' }], expect: { skill: null } })}\n\`\`\``

    const { outcome } = await draftFrom([fenced])

    expect(outcome).toMatchObject({ ok: true, drafting: { draft: { turns: [{ message: '帮我订明天下午的会议室' }], expect: { skill: null } } } })
  })

  test('an earlier question the model shortened, or spaced otherwise, is kept', async () => {
    const shortened = { ...VALID, turns: [{ message: '能做 什么' }, { message: '帮我订明天下午的会议室' }] }

    const { outcome } = await draftFrom([shortened])

    expect(outcome).toMatchObject({ ok: true, drafting: { draft: { turns: shortened.turns }, modelCalls: 1 } })
  })

  test('the example the prompt shows passes the output\'s validation', () => {
    const reading = readFlywheelCaseDraftOutput(JSON.stringify(FLYWHEEL_CASE_DRAFT_EXAMPLE), { skills: new Set(SKILLS), tools: new Set(TOOLS), priorQuestions: ['明天下午还有空的会议室吗'] })

    expect(reading).toEqual({ ok: true, judged: FLYWHEEL_CASE_DRAFT_EXAMPLE })
  })
})

describe('ctx.flywheelJudge.draftEvalCase: an output that is refused', () => {
  const unknownTool = { ...VALID, expect: { tools: { called: ['book_room', 'cancel_room'] } } }

  test('an expectation that names a tool the agent does not have goes back once with the error and the names, and the repaired output is the draft', async () => {
    const { outcome, adapter, texts } = await draftFrom([unknownTool, VALID])

    expect(outcome).toMatchObject({ ok: true, drafting: { draft: { expect: VALID.expect, writtenByModel: true }, modelCalls: 2, usedTokens: tokensOf(texts[0] ?? '') + tokensOf(texts[1] ?? '') } })
    expect(adapter.requests[1]).toMatchObject({ system: FLYWHEEL_CASE_DRAFT_REPAIR_SYSTEM, maxTokens: 4_096 })
    expect(promptOf(adapter.requests[1])).toEqual({
      invalid_output: texts[0],
      validation_errors: ['expect.tools.called: "cancel_room" is not a tool of the agent'],
      skill_names: SKILLS,
      tool_names: TOOLS,
      prior_questions: ['你能做什么'],
    })
  })

  test('an earlier question the model was not shown goes back once with the questions it was shown, and the repaired output is the draft', async () => {
    const invented = { ...VALID, turns: [{ message: '上次订的会议室太小了' }, { message: '帮我订明天下午的会议室' }] }

    const { outcome, adapter } = await draftFrom([invented, VALID])

    expect(outcome).toMatchObject({ ok: true, drafting: { draft: { turns: VALID.turns }, modelCalls: 2 } })
    expect(promptOf(adapter.requests[1])).toMatchObject({
      validation_errors: ['turns.0.message: not an earlier question shown, nor a part of one; copy one of prior_questions or leave the item out'],
      prior_questions: ['你能做什么'],
    })
  })

  test('an output still refused after the one repair fails the draft as invalid output, for good, with both calls\' cost', async () => {
    const { outcome, adapter, texts } = await draftFrom([unknownTool, unknownTool, VALID])

    expect(outcome).toEqual({
      ok: false,
      failure: {
        code: 'invalid_output', retryable: false, message: 'expect.tools.called: "cancel_room" is not a tool of the agent',
        modelCalls: 2, usedTokens: 2 * tokensOf(texts[0] ?? ''), rawOutputs: [texts[0], texts[1]],
      },
    })
    expect(adapter.requests).toHaveLength(2)
  })

  test.each([
    ['a skill the agent does not have', { ...VALID, expect: { skill: 'parking' } }, 'expect.skill: "parking" is not a skill of the agent'],
    ['a tool the agent does not have among those not to call', { ...VALID, expect: { tools: { not_called: ['cancel_room'] } } }, 'expect.tools.not_called: "cancel_room" is not a tool of the agent'],
    ['a target question without text', { turns: [{ message: '你能做什么' }, { message: ' ' }], expect: VALID.expect }, 'turns: the last question'],
    ['no question', { turns: [], expect: VALID.expect }, 'turns:'],
    ['more questions than the model was shown', { turns: [{ message: '你能做什么' }, { message: '做什么' }, { message: '三' }], expect: VALID.expect }, 'turns: at most 2'],
    ['an earlier question that adds words to the one shown', { turns: [{ message: '你能做什么，比如订车位' }, { message: '帮我订明天下午的会议室' }], expect: VALID.expect }, 'turns.0.message: not an earlier question shown'],
    ['no expectation', { ...VALID, expect: {} }, 'expect: at least one expectation is needed'],
    ['only expectation lists without an entry', { ...VALID, expect: { tools: { called: [] }, text: { includes: [] } } }, 'expect: at least one expectation is needed'],
    ['a pattern that does not compile', { ...VALID, expect: { text: { matches: '(' } } }, 'expect.text.matches: not a regular expression'],
    ['a range of model requests that is upside down', { ...VALID, expect: { model_requests: { min: 3, max: 1 } } }, 'expect.model_requests: min is above max'],
    ['a check a case file cannot make', { ...VALID, expect: { judge: '答复是否礼貌' } }, 'expect:'],
    ['a context value', { ...VALID, expect: { ...VALID.expect, context: { member: 'm-1' } } }, 'expect:'],
    ['text that is not JSON', '我无法完成这个请求。', 'the output is not one JSON object'],
  ])('%s is an invalid output', async (_fault, output, error) => {
    const { outcome } = await draftFrom([output, output])

    expect(outcome).toMatchObject({ ok: false, failure: { code: 'invalid_output', retryable: false, message: expect.stringContaining(error), modelCalls: 2 } })
  })

  test('a judge configured without a repair round fails on the first refused output', async () => {
    const adapter = new MockAdapter([textResponse(JSON.stringify(unknownTool)), textResponse(JSON.stringify(VALID))])
    const ctx = await judgeHost(adapter, { repairRounds: 0 })

    const outcome = await draft(ctx)

    expect(outcome).toMatchObject({ ok: false, failure: { code: 'invalid_output', modelCalls: 1 } })
  })
})

describe('ctx.flywheelJudge.draftEvalCase: a call that fails', () => {
  test('a provider that is out of quota fails the draft as worth another try', async () => {
    const adapter = new MockAdapter([() => { throw new LlmError('too many requests', 'RATE_LIMIT', { status: 429 }) }])

    const outcome = await draft(await judgeHost(adapter))

    expect(outcome).toMatchObject({ ok: false, failure: { code: 'rate_limited', retryable: true, modelCalls: 1, rawOutputs: [] } })
  })

  test('a caller that aborts gets no draft and no throw', async () => {
    const adapter = new MockAdapter([textResponse(JSON.stringify(VALID))])

    const outcome = await draft(await judgeHost(adapter), {}, AbortSignal.abort())

    expect(outcome).toMatchObject({ ok: false, failure: { code: 'aborted', retryable: false } })
  })
})
