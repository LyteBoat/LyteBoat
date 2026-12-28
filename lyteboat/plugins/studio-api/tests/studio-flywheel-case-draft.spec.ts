/**
 * The eval case draft read off a turn's material: which questions it sends,
 * what it expects of the last one, when what the turn did is no expectation,
 * and which of a case's texts the redaction rewrites.
 */
import { describe, expect, test } from 'vitest'
import type { FlywheelFailureCategory, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'
import { redactStudioFlywheelCaseTexts, studioFlywheelCaseDraftOf } from '../src/studio-flywheel-case-draft.ts'
import { STUDIO_FLYWHEEL_DEFAULT_REDACTIONS, compileStudioFlywheelRedactions } from '../src/studio-flywheel-redaction.ts'

const DEFAULTS = compileStudioFlywheelRedactions(STUDIO_FLYWHEEL_DEFAULT_REDACTIONS)

/** A completed turn 4 of a session: a skill load, two calls of one tool, a card, and three earlier exchanges. */
function turnMaterial(overrides: Partial<FlywheelTurnMaterial> = {}): FlywheelTurnMaterial {
  return {
    agentId: 'alpha',
    sessionId: 's1',
    turn: 4,
    turnIndex: 4,
    startedAt: 1_000,
    endedAt: 2_000,
    outcome: 'completed',
    contextKeys: ['account', 'channel'],
    activeSkill: 'orders',
    question: 'where is order 7',
    answer: 'Order 7 ships tomorrow.',
    items: [
      { kind: 'user', seq: 30, text: 'where is order 7' },
      { kind: 'tool', seq: 31, callId: 'c1', name: 'skill', arguments: { name: 'orders' }, result: 'loaded', isError: false },
      { kind: 'skill', seq: 31, skill: 'orders' },
      { kind: 'tool', seq: 32, callId: 'c2', name: 'find_order', arguments: { id: 7 }, result: '{"state":"packed"}', isError: false },
      { kind: 'tool', seq: 33, callId: 'c3', name: 'find_order', arguments: { id: 7 }, result: '{"state":"packed"}', isError: false },
      { kind: 'card', seq: 33, callId: 'c3', area: 'order', text: 'Order 7: packed' },
      { kind: 'assistant', seq: 34, text: 'Order 7 ships tomorrow.', byAdmission: false },
    ],
    prior: [
      { turn: 1, question: 'hello', answer: 'Hi.' },
      { turn: 2, question: 'my number is 13800138000', answer: 'Noted.' },
      { turn: 3, question: 'what can you do', answer: 'I look up orders.' },
    ],
    ...overrides,
  }
}

describe('studioFlywheelCaseDraftOf', () => {
  test('sends the earlier questions and then the turn\'s own, and expects what the turn did, when the issue is about the answer', () => {
    const draft = studioFlywheelCaseDraftOf({ failureCategory: 'answer_quality' }, turnMaterial())

    expect(draft).toEqual({
      contextKeys: ['account', 'channel'],
      turns: [{ message: 'hello' }, { message: 'my number is 13800138000' }, { message: 'what can you do' }, { message: 'where is order 7' }],
      expect: { skill: 'orders', tools: { called: ['find_order'] }, cards: { areas: ['order'] } },
      writtenByModel: false,
    })
  })

  test.each<FlywheelFailureCategory>(['skill_selection', 'tool_misuse', 'tool_arguments', 'admission', 'run_failure', 'loop_runaway'])('expects nothing of what the turn did when the issue\'s category is %s', (category) => {
    const draft = studioFlywheelCaseDraftOf({ failureCategory: category }, turnMaterial())

    expect(draft.expect).toEqual({})
    expect(draft.turns).toHaveLength(4)
  })

  test('goes by a person\'s corrected category before the review\'s own', () => {
    const corrected = studioFlywheelCaseDraftOf({ failureCategory: 'answer_quality', categoryOverride: 'tool_misuse' }, turnMaterial())
    const cleared = studioFlywheelCaseDraftOf({ failureCategory: 'tool_misuse', categoryOverride: 'ungrounded' }, turnMaterial())

    expect(corrected.expect).toEqual({})
    expect(cleared.expect).toMatchObject({ skill: 'orders' })
  })

  test('expects no skill, tool, or card of a turn that had none, and a rejection of a turn that was turned away', () => {
    const plain = turnMaterial({ outcome: 'rejected', items: [{ kind: 'user', seq: 30, text: 'where is order 7' }, { kind: 'assistant', seq: 31, text: 'I cannot help with that.', byAdmission: true }], prior: [] })
    delete plain.activeSkill

    const draft = studioFlywheelCaseDraftOf({ failureCategory: 'answer_quality' }, plain)

    expect(draft.expect).toEqual({ outcome: 'rejected' })
    expect(draft.turns).toEqual([{ message: 'where is order 7' }])
  })

  test('leaves out an earlier exchange that has no question', () => {
    const draft = studioFlywheelCaseDraftOf({}, turnMaterial({ prior: [{ turn: 2, question: '  ', answer: 'Noted.' }, { turn: 3, question: 'what can you do', answer: 'I look up orders.' }] }))

    expect(draft.turns).toEqual([{ message: 'what can you do' }, { message: 'where is order 7' }])
  })
})

describe('redactStudioFlywheelCaseTexts', () => {
  test('rewrites every message and every text the answer is checked against, and leaves names alone', () => {
    const redacted = redactStudioFlywheelCaseTexts({
      turns: [{ message: 'my number is 13800138000' }, { message: 'mail it to pat@mail.example.org' }],
      expect: { skill: 'orders', tools: { called: ['find_order'] }, text: { includes: ['13800138000'], excludes: ['card 6222020200012345'], matches: '^call 13800138000$' } },
    }, DEFAULTS)

    expect(redacted).toEqual({
      turns: [{ message: 'my number is {{PHONE}}' }, { message: 'mail it to {{EMAIL}}' }],
      expect: { skill: 'orders', tools: { called: ['find_order'] }, text: { includes: ['{{PHONE}}'], excludes: ['card {{ACCOUNT_NO}}'], matches: '^call {{PHONE}}$' } },
    })
  })

  test('adds no text expectation to a case that has none', () => {
    expect(redactStudioFlywheelCaseTexts({ turns: [{ message: 'hello' }], expect: { outcome: 'completed' } }, DEFAULTS)).toEqual({ turns: [{ message: 'hello' }], expect: { outcome: 'completed' } })
  })
})
