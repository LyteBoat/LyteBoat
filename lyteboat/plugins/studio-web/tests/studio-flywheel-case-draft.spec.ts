import { describe, expect, test } from 'vitest'
import type { FlywheelCaseDraft } from '@lyteboat/contracts/flywheel'
import {
  STUDIO_FLYWHEEL_CASE_CHECK_KINDS,
  STUDIO_FLYWHEEL_CASE_NO_SKILL,
  STUDIO_FLYWHEEL_CASE_OUTCOMES,
  isStudioFlywheelCaseSavable,
  studioFlywheelCaseAcknowledgmentOf,
  studioFlywheelCaseCheckLabel,
  studioFlywheelCaseCheckPlaceholder,
  studioFlywheelCaseCheckProblem,
  studioFlywheelCaseChecksOf,
  studioFlywheelCaseContextValue,
  studioFlywheelCaseDraftsRead,
  studioFlywheelCaseDrawerActions,
  studioFlywheelCaseEditOf,
  studioFlywheelCaseExpectOf,
  studioFlywheelCaseTurnLabel,
  studioFlywheelCaseWriteOf,
  withStudioFlywheelCaseTurnAdded,
  type StudioFlywheelCaseCheck,
  type StudioFlywheelCaseCheckKind,
  type StudioFlywheelCaseEdit,
} from '../src/client/studio-flywheel-case-draft.ts'

const draftOf = (fields: Partial<FlywheelCaseDraft> = {}): FlywheelCaseDraft => ({
  contextKeys: ['customer'], turns: [{ message: '看看我的订单' }, { message: '退掉第二个' }], expect: { skill: 'refund', tools: { called: ['find_order', 'refund_order'] } }, writtenByModel: false, ...fields,
})
const row = (kind: StudioFlywheelCaseCheckKind, value: string): Pick<StudioFlywheelCaseCheck, 'kind' | 'value'> => ({ kind, value })
const editOf = (fields: Partial<StudioFlywheelCaseEdit> = {}): StudioFlywheelCaseEdit => ({
  ...studioFlywheelCaseEditOf('issue-1', draftOf()), context: { customer: 'returning-buyer' }, ...fields,
})

describe('a draft as the case drawer edits it', () => {
  test('has a blank value per context field, the questions with the target last, and a row per check', () => {
    expect(studioFlywheelCaseEditOf('issue-1', draftOf())).toEqual({
      issueId: 'issue-1',
      contextKeys: ['customer'],
      context: { customer: '' },
      turns: ['看看我的订单', '退掉第二个'],
      checks: [
        { id: 'draft:0', kind: 'skill', value: 'refund' },
        { id: 'draft:1', kind: 'tools.called', value: 'find_order、refund_order' },
      ],
    })
  })

  test('keeps the context values on screen when the model\'s draft replaces the edit', () => {
    const kept = editOf({ context: { customer: 'returning-buyer', gone: 'x' } })

    const replaced = studioFlywheelCaseEditOf('issue-1', draftOf({ contextKeys: ['customer', 'channel'], turns: [{ message: '退款' }], expect: { outcome: 'completed' }, writtenByModel: true }), kept)

    expect(replaced.context).toEqual({ customer: 'returning-buyer', channel: '' })
    expect(replaced.turns).toEqual(['退款'])
    expect(replaced.checks).toEqual([{ id: 'draft:0', kind: 'outcome', value: 'completed' }])
  })

  test('has one blank question when the draft has none', () => {
    expect(studioFlywheelCaseEditOf('issue-1', draftOf({ turns: [] })).turns).toEqual([''])
  })

  test('writes one row per phrase of the answer\'s text, no skill as its own words, and each bound of the request count', () => {
    const checks = studioFlywheelCaseChecksOf({
      skill: null, cards: { areas: ['main'], count: 2 }, text: { includes: ['已退款', '3 个工作日'], excludes: ['抱歉'], matches: '^已' }, model_requests: { min: 1, max: 4 }, tools: { not_called: ['pay'] },
    })

    expect(checks.map(({ kind, value }) => [kind, value])).toEqual([
      ['skill', STUDIO_FLYWHEEL_CASE_NO_SKILL],
      ['tools.not_called', 'pay'],
      ['cards.areas', 'main'],
      ['cards.count', '2'],
      ['text.includes', '已退款'],
      ['text.includes', '3 个工作日'],
      ['text.excludes', '抱歉'],
      ['text.matches', '^已'],
      ['model_requests.min', '1'],
      ['model_requests.max', '4'],
    ])
  })
})

describe('the expectation the check rows make', () => {
  test('is the draft\'s own when its rows are read back unchanged', () => {
    const expectation = {
      skill: null, tools: { called: ['find_order'], not_called: ['pay'] }, cards: { areas: ['main', 'side'], count: 2 },
      outcome: 'completed' as const, text: { includes: ['已退款', '3 个工作日'], excludes: ['抱歉'], matches: '^已' }, model_requests: { min: 1, max: 4 },
    }

    expect(studioFlywheelCaseExpectOf(studioFlywheelCaseChecksOf(expectation))).toEqual(expectation)
  })

  test('drops a blank row and a row whose value cannot be a check', () => {
    expect(studioFlywheelCaseExpectOf([row('skill', '  '), row('cards.count', 'two'), row('text.matches', '('), row('outcome', 'nope'), row('tools.called', ' 、 ')])).toEqual({})
    expect(studioFlywheelCaseExpectOf([row('skill', ''), row('text.includes', '')])).toEqual({})
  })

  test('adds up the rows of one name list, each name once, and splits names on 、 commas and line ends', () => {
    expect(studioFlywheelCaseExpectOf([row('tools.called', 'find_order、 refund_order'), row('tools.called', 'refund_order,notify，log\nfind_order')])).toEqual({
      tools: { called: ['find_order', 'refund_order', 'notify', 'log'] },
    })
  })

  test('takes the last row of a single-valued check and trims what was typed', () => {
    expect(studioFlywheelCaseExpectOf([row('skill', 'refund'), row('skill', ' exchange '), row('model_requests.max', '3'), row('model_requests.max', ' 5 ')])).toEqual({
      skill: 'exchange', model_requests: { max: 5 },
    })
  })
})

describe('a check row', () => {
  test('is named as the eval pages name the check, the request count once per bound', () => {
    const labels = STUDIO_FLYWHEEL_CASE_CHECK_KINDS.map(studioFlywheelCaseCheckLabel)

    expect(new Set(labels).size).toBe(STUDIO_FLYWHEEL_CASE_CHECK_KINDS.length)
    expect(studioFlywheelCaseCheckLabel('model_requests.min')).toMatch(/（最少）$/u)
    expect(studioFlywheelCaseCheckLabel('model_requests.max')).toMatch(/（最多）$/u)
    expect(labels.every(label => label !== '')).toBe(true)
  })

  test('asks for what its kind takes, and for nothing where the outcome is chosen from a list', () => {
    expect(studioFlywheelCaseCheckPlaceholder('skill')).toContain(STUDIO_FLYWHEEL_CASE_NO_SKILL)
    expect(studioFlywheelCaseCheckPlaceholder('cards.count')).toBe('整数')
    expect(studioFlywheelCaseCheckPlaceholder('outcome')).toBe('')
  })

  test('has no problem when blank or usable, and says what is wrong when its value cannot be a check', () => {
    expect(studioFlywheelCaseCheckProblem(row('cards.count', ''))).toBeNull()
    expect(studioFlywheelCaseCheckProblem(row('cards.count', '3'))).toBeNull()
    expect(studioFlywheelCaseCheckProblem(row('model_requests.min', '1.5'))).toBe('写成整数')
    expect(studioFlywheelCaseCheckProblem(row('model_requests.max', '-1'))).toBe('写成整数')
    expect(studioFlywheelCaseCheckProblem(row('text.matches', '[a-'))).toBe('不是正则表达式')
    expect(studioFlywheelCaseCheckProblem(row('text.matches', '^已.+$'))).toBeNull()
    expect(studioFlywheelCaseCheckProblem(row('outcome', 'done'))).toBe('选一个结局')
    for (const outcome of STUDIO_FLYWHEEL_CASE_OUTCOMES) expect(studioFlywheelCaseCheckProblem(row('outcome', outcome))).toBeNull()
  })
})

describe('a request-context value as typed', () => {
  test('is the text itself when it is not JSON', () => {
    expect(studioFlywheelCaseContextValue(' returning-buyer ')).toBe('returning-buyer')
  })

  test('is what the text says when it is a JSON number, boolean, list or object', () => {
    expect(studioFlywheelCaseContextValue('42')).toBe(42)
    expect(studioFlywheelCaseContextValue('true')).toBe(true)
    expect(studioFlywheelCaseContextValue('["a", 1]')).toEqual(['a', 1])
    expect(studioFlywheelCaseContextValue('{"tier": "gold"}')).toEqual({ tier: 'gold' })
  })

  test('is the text inside the quotes when it is a quoted string', () => {
    expect(studioFlywheelCaseContextValue('"42"')).toBe('42')
  })

  test('is no value when nothing, null, or an empty string was typed', () => {
    expect(studioFlywheelCaseContextValue('   ')).toBeUndefined()
    expect(studioFlywheelCaseContextValue('null')).toBeUndefined()
    expect(studioFlywheelCaseContextValue('""')).toBeUndefined()
  })
})

describe('the questions of a case', () => {
  test('get a blank one right before the target when a turn is added', () => {
    expect(withStudioFlywheelCaseTurnAdded(['a', 'target'])).toEqual(['a', '', 'target'])
    expect(withStudioFlywheelCaseTurnAdded(['target'])).toEqual(['', 'target'])
  })

  test('are labelled 前文 except the last, the target turn', () => {
    expect(studioFlywheelCaseTurnLabel(0, 2)).toBe('第 1 轮 · 前文')
    expect(studioFlywheelCaseTurnLabel(1, 2)).toBe('第 2 轮 · 目标轮')
  })
})

describe('whether a case can be written', () => {
  test('is yes when every context field has a value, the target has a question, and a row makes a check', () => {
    expect(isStudioFlywheelCaseSavable(editOf())).toBe(true)
    expect(isStudioFlywheelCaseSavable(editOf({ contextKeys: [], context: {} }))).toBe(true)
  })

  test('is no while a context field has no test value', () => {
    expect(isStudioFlywheelCaseSavable(editOf({ context: { customer: ' ' } }))).toBe(false)
    expect(isStudioFlywheelCaseSavable(editOf({ context: { customer: 'null' } }))).toBe(false)
    expect(isStudioFlywheelCaseSavable(editOf({ context: {} }))).toBe(false)
  })

  test('is no while the target turn has no question, whatever the earlier ones say', () => {
    expect(isStudioFlywheelCaseSavable(editOf({ turns: ['看看我的订单', '  '] }))).toBe(false)
    expect(isStudioFlywheelCaseSavable(editOf({ turns: ['', '退掉第二个'] }))).toBe(true)
  })

  test('is no while no row makes a check or a row holds a value that cannot be one', () => {
    expect(isStudioFlywheelCaseSavable(editOf({ checks: [] }))).toBe(false)
    expect(isStudioFlywheelCaseSavable(editOf({ checks: [{ id: 'a', kind: 'text.includes', value: '' }] }))).toBe(false)
    expect(isStudioFlywheelCaseSavable(editOf({ checks: [{ id: 'a', kind: 'skill', value: 'refund' }, { id: 'b', kind: 'cards.count', value: 'two' }] }))).toBe(false)
  })
})

describe('the case a save sends', () => {
  test('carries the parsed context, the questions with the target last, and the rows\' expectation', () => {
    const edit = editOf({
      contextKeys: ['customer', 'vip', 'limits'],
      context: { customer: 'returning-buyer', vip: 'true', limits: '{"refund": 200}' },
      checks: [{ id: 'a', kind: 'skill', value: 'refund' }, { id: 'b', kind: 'text.includes', value: '' }, { id: 'c', kind: 'outcome', value: 'completed' }],
    })

    expect(studioFlywheelCaseWriteOf(edit)).toEqual({
      issueId: 'issue-1',
      context: { customer: 'returning-buyer', vip: true, limits: { refund: 200 } },
      turns: [{ message: '看看我的订单' }, { message: '退掉第二个' }],
      expect: { skill: 'refund', outcome: 'completed' },
    })
  })

  test('leaves out the earlier questions left blank and keeps the target last', () => {
    expect(studioFlywheelCaseWriteOf(editOf({ turns: ['', '看看我的订单', '  ', '退掉第二个'] })).turns).toEqual([{ message: '看看我的订单' }, { message: '退掉第二个' }])
    expect(studioFlywheelCaseWriteOf(editOf({ turns: ['退掉第二个'] })).turns).toEqual([{ message: '退掉第二个' }])
  })

  test('carries the places a person confirmed, and no such field when none was', () => {
    expect(studioFlywheelCaseWriteOf(editOf(), ['context.customer'])).toMatchObject({ issueId: 'issue-1', acknowledgedContextPaths: ['context.customer'] })
    expect(studioFlywheelCaseWriteOf(editOf())).not.toHaveProperty('acknowledgedContextPaths')
    expect(studioFlywheelCaseWriteOf(editOf(), [])).not.toHaveProperty('acknowledgedContextPaths')
  })
})

describe('what the case drawer asks before it writes values the logged request carried', () => {
  const refused = (issueId: string, paths: string[]) => ({ issueId, caseId: null, file: null, error: 'the logged request carried these values', refusal: { code: 'logged_value' as const, paths } })
  const written = (issueId: string) => ({ issueId, caseId: `flywheel-${issueId}`, file: `evals/flywheel-${issueId}.yml`, error: null })

  test('names the fields of the one case on screen, and the places to send as confirmed', () => {
    const asked = studioFlywheelCaseAcknowledgmentOf(['issue-1'], [refused('issue-1', ['context.customer'])])

    expect(asked?.message).toBe('这些字段填的是线上请求里的原值：customer。确认它们不是真实客户的标识，再写入。')
    expect([...asked?.paths ?? []]).toEqual([['issue-1', ['context.customer']]])
  })

  test('names each issue by its place on screen when the drawer shows several, and asks only about the cases refused for it', () => {
    const asked = studioFlywheelCaseAcknowledgmentOf(['a', 'b', 'c', 'd'], [
      written('a'),
      refused('b', ['context.customer', 'context.region.tags[0]']),
      { issueId: 'c', caseId: null, file: null, error: 'context.customer looks like a real phone', refusal: { code: 'redactable', field: 'context.customer', formats: ['phone'] } },
      refused('d', ['context.客户 编号']),
    ])

    expect(asked?.message).toBe('这些字段填的是线上请求里的原值：问题 2 的 customer、region.tags[0]；问题 4 的 客户 编号。确认它们不是真实客户的标识，再写入。')
    expect([...asked?.paths ?? []]).toEqual([['b', ['context.customer', 'context.region.tags[0]']], ['d', ['context.客户 编号']]])
  })

  test('asks nothing when no case was refused for a logged value', () => {
    expect(studioFlywheelCaseAcknowledgmentOf(['a'], [written('a')])).toBeNull()
    expect(studioFlywheelCaseAcknowledgmentOf(['a'], [{ issueId: 'a', caseId: null, file: null, error: 'the last turn needs at least one expectation' }])).toBeNull()
    expect(studioFlywheelCaseAcknowledgmentOf([], [])).toBeNull()
  })
})

describe('what the case drawer\'s buttons allow', () => {
  test('a case is saved while a model\'s draft is still awaited, and the model is asked again only once none is', () => {
    expect(studioFlywheelCaseDrawerActions([editOf()], false, 1)).toEqual({ save: true, generate: false })
    expect(studioFlywheelCaseDrawerActions([editOf()], false, 0)).toEqual({ save: true, generate: true })
  })

  test('nothing is saved while one case cannot be, while a write is under way, or with no case to edit', () => {
    expect(studioFlywheelCaseDrawerActions([editOf(), editOf({ context: { customer: '' } })], false, 0)).toEqual({ save: false, generate: true })
    expect(studioFlywheelCaseDrawerActions([editOf()], true, 0)).toEqual({ save: false, generate: false })
    expect(studioFlywheelCaseDrawerActions([], false, 0)).toEqual({ save: false, generate: false })
  })
})

describe('a reading of the model drafts the case drawer waits for', () => {
  const modelDraft = draftOf({ turns: [{ message: '退款' }], writtenByModel: true })
  const answered = (issueId: string, model: 'none' | 'queued' | 'ready' | 'failed') => ({ issueId, answer: { draft: model === 'ready' ? modelDraft : draftOf(), model } })

  test('puts a ready draft on screen, reports a failed one, and goes on waiting for a queued one', () => {
    const read = studioFlywheelCaseDraftsRead(new Set(['a', 'b', 'c']), [answered('a', 'ready'), answered('b', 'failed'), answered('c', 'queued')], true)

    expect(read).toEqual({ ready: [{ issueId: 'a', draft: modelDraft }], failed: ['b'], awaited: ['c'], stranded: [] })
  })

  test('drops a draft that arrives for an issue saved meanwhile, so it replaces nothing', () => {
    const afterSave = studioFlywheelCaseDraftsRead(new Set(), [answered('a', 'ready'), answered('b', 'failed')], true)
    const afterSavingOne = studioFlywheelCaseDraftsRead(new Set(['b']), [answered('a', 'ready'), answered('b', 'ready')], true)

    expect(afterSave).toEqual({ ready: [], failed: [], awaited: [], stranded: [] })
    expect(afterSavingOne.ready.map(entry => entry.issueId)).toEqual(['b'])
  })

  test('stops waiting for a queued draft when no scoring process serves the agent, and still takes the ready ones', () => {
    const read = studioFlywheelCaseDraftsRead(new Set(['a', 'b']), [answered('a', 'queued'), answered('b', 'ready')], false)

    expect(read.awaited).toEqual([])
    expect(read.stranded).toEqual(['a'])
    expect(read.ready.map(entry => entry.issueId)).toEqual(['b'])
  })

  test('counts a draft the Studio no longer knows as failed', () => {
    expect(studioFlywheelCaseDraftsRead(new Set(['a']), [answered('a', 'none')], true).failed).toEqual(['a'])
  })
})
