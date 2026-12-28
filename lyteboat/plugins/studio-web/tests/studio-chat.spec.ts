/**
 * The dock's model without a browser: the enterprise stream cut into frames and
 * folded into one answer, a stored session read back as its conversation, a
 * turn's facts, what the agent's eval cases offer, the request context a
 * message goes out with, the A2UI bindings and colours a card resolves, and the
 * components an agent's card components module provides.
 */
import { describe, expect, it } from 'vitest'
import type { ChatEnterpriseEvent, ChatEnterpriseFrame, ChatEnterpriseFrameData } from '@lyteboat/contracts'
import type { StudioEvalCaseFile, StudioTimelineItem } from '@lyteboat/contracts/studio'
import {
  STUDIO_CHAT_ANSWER_START,
  foldStudioChatFrame,
  splitStudioChatStream,
  studioChatContextOf,
  studioChatExchangesOf,
  studioChatProfiles,
  studioChatQuestions,
  studioChatTurnFacts,
} from '../src/client/studio-chat-messages.ts'
import {
  studioA2uiChildIds,
  studioA2uiHidden,
  studioA2uiLength,
  studioA2uiListItems,
  studioA2uiRowScope,
  studioA2uiSpacing,
  studioA2uiSurface,
  studioA2uiText,
  studioA2uiTextSize,
} from '../src/client/studio-a2ui-binding.ts'
import { studioA2uiFill, studioA2uiInk } from '../src/client/studio-a2ui-colour.ts'
import { studioAgentCardComponentsOf } from '../src/client/studio-agent-card-components.ts'

function frame(id: number, event: ChatEnterpriseEvent, data: Partial<ChatEnterpriseFrameData> = {}): ChatEnterpriseFrame {
  return {
    protocol: 'AGUI',
    id,
    event,
    data: { code: 'success', conversation_id: 's1', message_id: 'm1', timestamp: '0', ui_protocol: 'text', ui_data: '', turn: 2, agent_name: 'finance', ...data },
  }
}

describe('stream', () => {
  it('splitStudioChatStream returns complete blocks and keeps the incomplete one', () => {
    const first = frame(1, 'run_started')
    const second = frame(2, 'run_finished')
    const text = `event: run_started\ndata: ${JSON.stringify(first)}\n\n: keep-alive\n\ndata: ${JSON.stringify(second)}\n\ndata: {"prot`
    const { frames, rest } = splitStudioChatStream(text)
    expect(frames).toEqual([first, second])
    expect(rest).toBe('data: {"prot')
  })

  it('foldStudioChatFrame builds thinking, tool steps, text, cards, and the outcome in stream order', () => {
    const card = { surfaceId: 'c1', rootComponentId: 'root', components: [] }
    const frames = [
      frame(1, 'run_started'),
      frame(2, 'reasoning_message_content', { ui_data: { think: 'thinking', content: ['先看'] } }),
      frame(3, 'reasoning_message_content', { ui_data: { think: 'thinking', content: ['资产'] } }),
      frame(4, 'reasoning_message_content', { ui_data: { think: 'get_assets', content: [{ customer: 'c1' }] } }),
      frame(5, 'text_message_content', { ui_data: '你好' }),
      frame(6, 'text_message_content', { ui_data: '，世界' }),
      frame(7, 'text_message_content', { ui_protocol: 'A2UI', ui_data: card }),
      frame(8, 'text_message_content', { ui_data: '结束' }),
      frame(9, 'run_finished', { extra: { run_outcome: 'completed' } }),
    ]
    const answer = frames.reduce(foldStudioChatFrame, STUDIO_CHAT_ANSWER_START)
    expect(answer).toEqual({
      steps: [{ kind: 'thinking', label: '', detail: '先看资产' }, { kind: 'tool', label: 'get_assets', detail: '{"customer":"c1"}' }],
      parts: [{ kind: 'text', text: '你好，世界' }, { kind: 'card', payload: card }, { kind: 'text', text: '结束' }],
      toolCalled: false,
      state: 'finished',
      outcome: 'completed',
      sessionId: 's1',
      turn: 2,
    })
    expect(STUDIO_CHAT_ANSWER_START).toEqual({ steps: [], parts: [], toolCalled: false, state: 'running' })
  })

  it('foldStudioChatFrame moves the text before a tool call into the steps once more text comes, and leaves the cards', () => {
    const card = { surfaceId: 'c1' }
    const toolCall = frame(3, 'reasoning_message_content', { ui_data: { think: 'get_assets', content: [{}] } })
    const before = [
      frame(1, 'text_message_content', { ui_data: '我先查一下。' }),
      frame(2, 'text_message_content', { ui_protocol: 'A2UI', ui_data: card }),
      toolCall,
    ].reduce(foldStudioChatFrame, STUDIO_CHAT_ANSWER_START)

    const after = [frame(4, 'text_message_content', { ui_data: '合计' }), frame(5, 'text_message_content', { ui_data: ' 8 万' })].reduce(foldStudioChatFrame, before)

    expect(before.parts).toEqual([{ kind: 'text', text: '我先查一下。' }, { kind: 'card', payload: card }])
    expect(after.steps).toEqual([{ kind: 'tool', label: 'get_assets', detail: '{}' }, { kind: 'text', label: '中间输出', detail: '我先查一下。' }])
    expect(after.parts).toEqual([{ kind: 'card', payload: card }, { kind: 'text', text: '合计 8 万' }])
  })

  it('foldStudioChatFrame marks the answer failed with the message when the run errors', () => {
    const answer = foldStudioChatFrame(STUDIO_CHAT_ANSWER_START, frame(1, 'run_error', { ui_data: 'session busy' }))
    expect(answer).toMatchObject({ state: 'failed', error: 'session busy' })
  })
})

describe('turn facts', () => {
  it('studioChatTurnFacts reads the last skill, the model, the outcome, and the duration of one turn only', () => {
    const items: StudioTimelineItem[] = [
      { kind: 'user', seq: 1, turn: 1, time: 100, text: 'a', imported: false },
      { kind: 'skill', seq: 2, turn: 1, time: 110, skill: 'old' },
      { kind: 'turn-end', seq: 3, turn: 1, time: 200, outcome: 'completed' },
      { kind: 'user', seq: 4, turn: 2, time: 1000, text: 'b', imported: false },
      { kind: 'skill', seq: 5, turn: 2, time: 1010, skill: 'asset' },
      { kind: 'skill', seq: 6, turn: 2, time: 1020, skill: 'advice' },
      { kind: 'assistant', seq: 7, turn: 2, time: 2000, text: 'x', model: 'deepseek/flash', answeredByAdmission: false, imported: false },
      { kind: 'turn-end', seq: 8, turn: 2, time: 2400, outcome: 'completed' },
    ]
    expect(studioChatTurnFacts(items, 2)).toEqual({ skill: 'advice', model: 'deepseek/flash', outcome: 'completed', durationMs: 1400 })
  })

  it('studioChatTurnFacts returns nothing for a turn the timeline does not have yet', () => {
    expect(studioChatTurnFacts([], 3)).toEqual({})
  })
})

describe('stored session', () => {
  it('studioChatExchangesOf reads each turn back as a question and its answer', () => {
    const items: StudioTimelineItem[] = [
      { kind: 'user', seq: 1, turn: 1, time: 1000, text: '看看资产', imported: false },
      { kind: 'assistant', seq: 2, turn: 1, time: 1100, text: '我先查一下。', reasoning: '要查资产', answeredByAdmission: false, imported: false },
      { kind: 'tool', seq: 3, turn: 1, time: 1200, callId: 'c', name: 'get_assets', arguments: { customer: 'c1' }, isError: false, cards: [], pruned: false },
      { kind: 'assistant', seq: 4, turn: 1, time: 1300, text: '合计 8 万\n[[card:asset_overview]]', answeredByAdmission: false, imported: false },
      { kind: 'turn-end', seq: 5, turn: 1, time: 3000, outcome: 'completed' },
      { kind: 'user', seq: 6, turn: 2, time: 4000, text: '再说说', imported: false },
      { kind: 'turn-end', seq: 7, turn: 2, time: 4500, outcome: 'aborted' },
    ]

    const [first, second] = studioChatExchangesOf('s1', items)

    expect(first).toEqual({
      id: 's1:1',
      question: '看看资产',
      answer: {
        steps: [
          { kind: 'thinking', label: '', detail: '要查资产' },
          { kind: 'tool', label: 'get_assets', detail: '{"customer":"c1"}' },
          { kind: 'text', label: '中间输出', detail: '我先查一下。' },
        ],
        parts: [{ kind: 'text', text: '合计 8 万\n`卡片：asset_overview`' }],
        toolCalled: false,
        state: 'finished',
        outcome: 'completed',
        sessionId: 's1',
        turn: 1,
      },
      facts: { outcome: 'completed', durationMs: 2000 },
    })
    expect(second?.answer).toMatchObject({ parts: [], state: 'stopped', outcome: 'aborted' })
  })

  it('studioChatExchangesOf returns nothing for a session without a human message', () => {
    expect(studioChatExchangesOf('s1', [{ kind: 'compaction', seq: 1, turn: 1, time: 1, replaced: 3 }])).toEqual([])
  })
})

describe('offers', () => {
  const files: StudioEvalCaseFile[] = [{
    file: 'evals/cases.yml',
    cases: [
      { id: 'a', context: { customer: 'young' }, turns: [{ message: '看看资产', expect: { skill: 'asset' } }, { message: '给点建议', context: { customer: 'old' }, expect: { skill: 'advice' } }] },
      { id: 'b', context: { customer: 'young' }, turns: [{ message: '看看资产', expect: {} }] },
      { id: 'c', context: { customer: 'x', region: 'sh' }, turns: [{ message: '三', expect: {} }] },
      ...['四', '五', '六', '七', '八', '九', '十'].map(message => ({ id: message, turns: [{ message, expect: {} }] })),
    ],
  }]

  it('studioChatProfiles returns each distinct context once, named by its field or its JSON', () => {
    expect(studioChatProfiles(files)).toEqual([
      { label: 'customer: young', context: { customer: 'young' } },
      { label: 'customer: old', context: { customer: 'old' } },
      { label: '{"customer":"x","region":"sh"}', context: { customer: 'x', region: 'sh' } },
    ])
  })

  it('studioChatQuestions puts the first messages that try another skill first, drops repeats, and stops at six', () => {
    const cases = [{ message: '你好', expect: {} }, { message: '看看资产', expect: { skill: 'asset' } }, { message: '资产呢', expect: { skill: 'asset' } }, { message: '给点建议', expect: { skill: 'advice' } }]

    expect(studioChatQuestions([{ file: 'evals/a.yml', cases: cases.map((turn, index) => ({ id: String(index), turns: [turn] })) }])).toEqual(['看看资产', '给点建议', '你好', '资产呢'])
    expect(studioChatQuestions(files)).toEqual(['看看资产', '三', '四', '五', '六', '七'])
    expect(studioChatQuestions([])).toEqual([])
  })

  it('studioChatContextOf sends the first profile before any pick, and nothing for 不带', () => {
    const profiles = studioChatProfiles(files)

    expect(studioChatContextOf(undefined, '', profiles)).toEqual({ context: { customer: 'young' } })
    expect(studioChatContextOf(1, '', profiles)).toEqual({ context: { customer: 'old' } })
    expect(studioChatContextOf('none', '{"a":1}', profiles)).toEqual({})
    expect(studioChatContextOf(undefined, '', [])).toEqual({})
  })

  it('studioChatContextOf takes a typed object and refuses anything else', () => {
    expect(studioChatContextOf('typed', '{"a":1}', [])).toEqual({ context: { a: 1 } })
    expect(studioChatContextOf('typed', '  ', [])).toEqual({})
    expect(studioChatContextOf('typed', '[1]', [])).toEqual({ error: '请求上下文要是一个 JSON 对象' })
    expect(studioChatContextOf('typed', '{', [])).toEqual({ error: '请求上下文不是合法的 JSON' })
  })
})

describe('A2UI bindings', () => {
  const payload = {
    surfaceId: 'card-1',
    rootComponentId: 'root',
    components: [
      { id: 'root', component: { Column: { children: { explicitList: ['title', 'rows', ''] } } } },
      { id: 'title', component: { Text: { text: { path: 'title' }, size: 'xlarge' } } },
      { id: 'rows', component: { List: { dataSource: { path: 'items' }, children: ['row'] } } },
    ],
    data: { title: { literalString: '资产' }, items: [{ name: '基金', amount: 10 }, '现金'], flag: 0 },
  }

  it('studioA2uiSurface reads the components by id and ignores other events', () => {
    const surface = studioA2uiSurface(payload)
    expect(surface?.rootId).toBe('root')
    expect(surface?.components.get('title')).toEqual({ type: 'Text', props: { text: { path: 'title' }, size: 'xlarge' } })
    expect(studioA2uiChildIds(surface?.components.get('root')?.props ?? {})).toEqual(['title', 'rows'])
    expect(studioA2uiSurface({ ...payload, event: 'dataModelUpdate' })).toBeNull()
  })

  it('studioA2uiText resolves paths from the row scope first, nested bindings, and literal fallbacks', () => {
    const items = studioA2uiListItems({ path: 'items' }, payload.data)
    const row = studioA2uiRowScope(items[0] ?? null)
    expect(studioA2uiText({ path: 'title' }, null, payload.data)).toBe('资产')
    expect(studioA2uiText({ path: 'name' }, row, payload.data)).toBe('基金')
    expect(studioA2uiText({ path: 'item.amount' }, row, payload.data)).toBe('10')
    expect(studioA2uiText({ path: 'item' }, studioA2uiRowScope(items[1] ?? null), payload.data)).toBe('现金')
    expect(studioA2uiText({ path: 'missing', literalString: '无' }, null, payload.data)).toBe('无')
  })

  it('studioA2uiHidden hides on a truthy value and inverts with negate', () => {
    expect(studioA2uiHidden({ path: 'flag' }, null, payload.data)).toBe(false)
    expect(studioA2uiHidden({ path: 'flag', negate: true }, null, payload.data)).toBe(true)
    expect(studioA2uiHidden(true, null, payload.data)).toBe(true)
  })

  it('studioA2uiLength and studioA2uiTextSize map numbers and names onto CSS', () => {
    expect(studioA2uiLength(50, '%')).toBe('50%')
    expect(studioA2uiLength(8)).toBe('8px')
    expect(studioA2uiLength('auto')).toBe('auto')
    expect(studioA2uiTextSize('xlarge')).toBe('16px')
    expect(studioA2uiTextSize('huge')).toBeUndefined()
  })

  it('studioA2uiSpacing reads four sides as top, bottom, left, right', () => {
    expect(studioA2uiSpacing([1, 2, 3, '4px'])).toBe('1px 4px 2px 3px')
    expect(studioA2uiSpacing(8)).toBe('8px')
    expect(studioA2uiSpacing([1, 2])).toBeUndefined()
  })
})

describe('A2UI colours', () => {
  it('studioA2uiInk and studioA2uiFill keep the written colour in the light theme and compute the dark one from it', () => {
    expect(studioA2uiInk('#1A1A1A')).toBe('light-dark(#1A1A1A, oklch(from #1A1A1A max(l, calc(1 - 0.4 * l)) c h))')
    expect(studioA2uiFill('#FFF')).toBe('light-dark(#FFF, oklch(from #FFF min(l, max(calc(1.24 - l), min(calc(1.24 - l + 3 * c), calc(2.1 - 2 * l)))) c h))')
  })

  it('studioA2uiFill leaves an absent colour, a token, and a gradient as they are', () => {
    expect(studioA2uiFill(undefined)).toBeUndefined()
    expect(studioA2uiFill('var(--surface)')).toBe('var(--surface)')
    expect(studioA2uiFill('linear-gradient(red, blue)')).toBe('linear-gradient(red, blue)')
  })
})

describe('agent card components', () => {
  it('studioAgentCardComponentsOf keeps the functions of the default export', () => {
    const pie = (): null => null
    const components = studioAgentCardComponentsOf({ default: { Pie: pie } })
    expect([...components.draws]).toEqual([['Pie', pie]])
    expect(components.problems).toEqual([])
  })

  it('studioAgentCardComponentsOf leaves out a default type and a value that is not a function, naming each', () => {
    const components = studioAgentCardComponentsOf({ default: { Row: () => null, Gauge: 'svg', Pie: () => null } })
    expect([...components.draws.keys()]).toEqual(['Pie'])
    expect(components.problems).toEqual(['card-components.js：Row 和默认组件重名，仍按默认画法', 'card-components.js：Gauge 不是函数'])
  })

  it('studioAgentCardComponentsOf provides nothing when the default export is not an object', () => {
    for (const namespace of [{}, { default: [() => null] }, { default: () => null }, null]) {
      expect(studioAgentCardComponentsOf(namespace)).toEqual({ draws: new Map(), problems: ['card-components.js 的默认导出不是「组件名 → 函数」的对象'] })
    }
  })
})
