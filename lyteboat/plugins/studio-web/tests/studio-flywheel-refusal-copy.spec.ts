import { describe, expect, test } from 'vitest'
import type { StudioFlywheelCaseRefusal } from '@lyteboat/contracts/studio-flywheel'
import {
  STUDIO_FLYWHEEL_UNSERVED_TEXT, studioFlywheelCaseRefusalText, studioFlywheelDecisionRefusalText, studioFlywheelPreconditionText, studioFlywheelRefusalText,
} from '../src/client/studio-flywheel-refusal-copy.ts'

test('a refused write says the scoring service is not running when its precondition failed', () => {
  expect(studioFlywheelRefusalText('review', 'precondition_failed', 'flywheel is not served')).toBe('评分服务没有运行')
  expect(studioFlywheelRefusalText('recheck', 'precondition_failed', 'flywheel is not served')).toBe('评分服务没有运行')
})

test('a failed precondition is named by its reason, and an absent or unknown reason means no scoring process', () => {
  expect(studioFlywheelPreconditionText('scoring_off')).toBe('打分已关闭')
  expect(studioFlywheelPreconditionText('no_judge_model')).toBe('没有可用的评分模型')
  expect(studioFlywheelPreconditionText('not_served')).toBe(STUDIO_FLYWHEEL_UNSERVED_TEXT)
  expect(studioFlywheelPreconditionText(undefined)).toBe('评分服务没有运行')
  expect(studioFlywheelPreconditionText('toString')).toBe('评分服务没有运行')
  expect(studioFlywheelRefusalText('review', 'precondition_failed', 'scoring is turned off', 'scoring_off')).toBe('打分已关闭')
  expect(studioFlywheelRefusalText('recheck', 'precondition_failed', 'cannot be judged', 'no_judge_model')).toBe('没有可用的评分模型')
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

test('a rejection or an undo refused with a conflict says the issue has gone on, and a confirmation that the turn has no judgment', () => {
  const said = 'issue 70474ced6a7a is converted; it can no longer be rejected or reopened for a decision'

  expect(studioFlywheelDecisionRefusalText('rejected', 'conflict', said)).toBe('已转用例、已修复、已解决、已复发的问题不能驳回或撤销，页面已刷新')
  expect(studioFlywheelDecisionRefusalText('pending', 'conflict', said)).toBe('已转用例、已修复、已解决、已复发的问题不能驳回或撤销，页面已刷新')
  expect(studioFlywheelDecisionRefusalText('confirmed', 'conflict', 'review turn has no judgment to decide about')).toBe('这一轮还没有评审结论，不能确认')
  expect(studioFlywheelDecisionRefusalText('rejected', 'not_found', 'no such review turn')).toBe('no such review turn')
})

describe('why an eval case was not written or drafted', () => {
  const worded: [string, string][] = [
    ['context.customer looks like a real phone; give a test value, which is written to the case file as it is', '请求上下文 customer 里有像真实手机号的内容，换掉再保存'],
    ['context.profile.contacts[0] looks like a real email, account_no; give a test value, which is written to the case file as it is', '请求上下文 profile.contacts[0] 里有像真实邮箱、账号的内容，换掉再保存'],
    ['key 2 of context.customer looks like a real id_card; a key is written to the case file as it is, so name it otherwise', '请求上下文 customer 的第 2 个键里有像真实身份证号的内容，换掉再保存'],
    ['expect.text.matches looks like a real phone; a pattern and a name are written to the case file as they are, so write it without that value', '检查项「回答匹配」里有像真实手机号的内容，换掉再保存'],
    ['expect.tools.called[1] looks like a real account_no; a pattern and a name are written to the case file as they are', '检查项「调用工具」里有像真实账号的内容，换掉再保存'],
    ['context.customer looks like a real loyalty_card; give a test value', '请求上下文 customer 里有像真实「loyalty_card」的内容，换掉再保存'],
    ['context.customer looks like a real 客户号; give a test value, which is written to the case file as it is', '请求上下文 customer 里有像真实「客户号」的内容，换掉再保存'],
    ['context.customer looks like a real customer.no, 会员 卡; give a test value', '请求上下文 customer 里有像真实「customer.no」、「会员 卡」的内容，换掉再保存'],
    ['context.客户 编号 looks like a real phone; give a test value', '请求上下文 客户 编号 里有像真实手机号的内容，换掉再保存'],
    [
      'context.customer is the value the logged request carried; give a test value of your own, or name the place in acknowledgedContextPaths once you know it identifies no real person',
      '请求上下文 customer 填的是线上请求里的原值，换成自己写的测试值，或者写入时确认它不是真实客户的标识',
    ],
    [
      'context.customer, context.region.code are the values the logged request carried; give test values of your own, or name these places in acknowledgedContextPaths once you know they identify no real person',
      '请求上下文 customer、region.code 填的是线上请求里的原值，换成自己写的测试值，或者写入时确认它不是真实客户的标识',
    ],
    ['expect.skill names no skill the agent has; a name is written to the case file as it is, so check its spelling', '检查项「启用技能」填的不是这个智能体的技能，核对一下名字'],
    ['expect.tools.called[1] names no tool the agent has and its model can reach; a name is written to the case file as it is, so check its spelling', '检查项「调用工具」里有这个智能体没有的工具，或者模型用不到它，核对一下名字'],
    ['the agent is not mounted, so the skill and the tools the case names cannot be checked; get the agent to load first', '智能体没有加载起来，核对不了用例里的技能名和工具名，先让它加载成功'],
    ['expect.text.matches holds the placeholder {{PHONE}}, which stands for a redacted value and is no pattern; write the pattern without it', '检查项「回答匹配」里有脱敏占位符 {{PHONE}}，它不是正则，去掉再保存'],
    ['the request context needs a test value for customer, channel', '请求上下文还缺测试值：customer、channel'],
    ['the turn\'s request carried no context key region; the case takes only customer', '这一轮的请求没有上下文字段 region'],
    ['issue 70474ced6a7a already has the eval case flywheel-aaedb8de82b8; an issue gets one case', '这条问题已经有用例 flywheel-aaedb8de82b8，一条问题只转一次'],
    ['issue 70474ced6a7a is fixed; an eval case is written from an issue that is confirmed or reopened', '这条问题现在是「已修复」，只有已确认和已复发的问题能转用例'],
    ['the log of session session-4c1d9e77 no longer holds turn 3, so no eval case can be drafted from it', '会话日志里已经没有这一轮，转不了用例'],
    ['the last turn needs at least one expectation; a case that checks nothing guards nothing', '目标轮至少要有一条检查项'],
    ['issue 70474ced6a7a changed while its case was written, so the case is not kept', '写入时这条问题的状态变了，用例没有保留，刷新后再试'],
    ['agent desk has no issue 70474ced6a7a', '这条问题已经不存在'],
    ['flywheel-70474ced6a7a.yml exists already; a case file is never replaced', '用例文件 flywheel-70474ced6a7a.yml 已经存在，不会覆盖'],
    [
      'flywheel-70474ced6a7a.yml exists already; a case file is never replaced. Issue 70474ced6a7a is not linked to it, so a write that did not finish left it there: unless someone is writing this case right now, delete evals/flywheel-70474ced6a7a.yml from the agent\'s directory and try again',
      '用例文件 flywheel-70474ced6a7a.yml 已经存在，这条问题却没有关联它，是上次没写完留下的。确认没有人正在写，删掉智能体目录里的 evals/flywheel-70474ced6a7a.yml 再试',
    ],
    ['evals of the agent is a file, not a directory, so flywheel-70474ced6a7a.yml is not written', '智能体目录里的 evals 是文件，不是目录，写不进去'],
    ['the Studio failed while writing this case, so it is not kept; the Studio\'s log says why', 'Studio 写这条用例时出错，用例没有保留，原因见 Studio 的日志'],
    ['eval-runner: evals/flywheel-70474ced6a7a.yml: cases.0.turns.0.expect.text.matches: is not a regular expression', '检查项「回答匹配」写的不是正则表达式'],
  ]

  test.each(worded)('is said in the page\'s words: %s', (said, text) => {
    expect(studioFlywheelCaseRefusalText(said)).toBe(text)
  })

  const parts: [StudioFlywheelCaseRefusal, string][] = [
    [{ code: 'context_missing', keys: ['customer', '客户 编号'] }, '请求上下文还缺测试值：customer、客户 编号'],
    [{ code: 'context_unknown', keys: ['region'] }, '这一轮的请求没有上下文字段 region'],
    [{ code: 'redactable', field: 'context.customer', formats: ['phone'] }, '请求上下文 customer 里有像真实手机号的内容，换掉再保存'],
    [{ code: 'redactable', field: 'context.客户 编号', formats: ['客户号', 'customer.no', 'email'] }, '请求上下文 客户 编号 里有像真实「客户号」、「customer.no」、邮箱的内容，换掉再保存'],
    [{ code: 'redactable', field: 'context.profile.owners', key: 2, formats: ['id_card'] }, '请求上下文 profile.owners 的第 2 个键里有像真实身份证号的内容，换掉再保存'],
    [{ code: 'redactable', field: 'expect.tools.not_called[1]', formats: ['account_no'] }, '检查项「不调用工具」里有像真实账号的内容，换掉再保存'],
    [{ code: 'logged_value', paths: ['context.customer', 'context.region.tags[0]'] }, '请求上下文 customer、region.tags[0] 填的是线上请求里的原值，换成自己写的测试值，或者写入时确认它不是真实客户的标识'],
    [{ code: 'unknown_name', field: 'expect.skill', kind: 'skill' }, '检查项「启用技能」填的不是这个智能体的技能，核对一下名字'],
    [{ code: 'unknown_name', field: 'expect.tools.not_called[0]', kind: 'tool' }, '检查项「不调用工具」里有这个智能体没有的工具，或者模型用不到它，核对一下名字'],
    [{ code: 'placeholder_pattern', field: 'expect.text.matches', placeholder: '{{客户号}}' }, '检查项「回答匹配」里有脱敏占位符 {{客户号}}，它不是正则，去掉再保存'],
  ]

  test.each(parts)('is built from the parts the refusal carries, whatever its sentence says: %j', (refusal, text) => {
    expect(studioFlywheelCaseRefusalText('a sentence the page has never seen', refusal)).toBe(text)
  })

  test('is a general sentence, never the Studio\'s own, for a reason the page does not know', () => {
    const general = studioFlywheelCaseRefusalText('the disk is full')

    expect(general).toBe('用例没有通过检查，改一下内容再试')
    expect(studioFlywheelCaseRefusalText('')).toBe(general)
    expect(studioFlywheelCaseRefusalText('cases.0.id: must be unique')).toBe(general)
  })
})
