/**
 * What the judge's tests share: a turn of a room-booking agent as the session
 * log would hand it over, the agent's capabilities, and the JSON a scripted
 * model answers with.
 */
import { FLYWHEEL_GENERAL_CAPABILITY } from '@lyteboat/contracts/flywheel'
import type { FlywheelCapability, FlywheelTurnMaterial } from '@lyteboat/contracts/flywheel'

export const JUDGE_MODEL = { provider: 'mock', model: 'judge-1' }

export const ROOM_BOOKING = '会议室预订'

/** The general capability as a caller hands it over beside the agent's skills. */
export const GENERAL_CAPABILITY: FlywheelCapability = { agentId: 'helpdesk', ...FLYWHEEL_GENERAL_CAPABILITY, kind: 'built', enabled: true }

export const GENERAL_ANSWER = FLYWHEEL_GENERAL_CAPABILITY.name

export const CAPABILITIES: FlywheelCapability[] = [
  { agentId: 'helpdesk', capabilityId: 'cap-room', kind: 'built', skill: 'room-booking', name: ROOM_BOOKING, description: '查询并预订会议室', enabled: true },
  GENERAL_CAPABILITY,
  { agentId: 'helpdesk', capabilityId: 'cap-retired', kind: 'built', skill: 'desk-booking', name: '工位预订', description: '已下线', enabled: false },
  { agentId: 'helpdesk', capabilityId: 'cand-repair', kind: 'candidate', name: '设备报修', description: '报修办公设备', enabled: true },
]

export const ANSWER = '已为你预订明天 14:00 的 3 号会议室。'

/**
 * @param overrides - the fields this turn differs in.
 * @returns a completed turn: a question (seq 10), a skill (11), one tool call (12), the answer (13).
 */
export function turnMaterial(overrides: Partial<FlywheelTurnMaterial> = {}): FlywheelTurnMaterial {
  return {
    agentId: 'helpdesk',
    sessionId: 'session-1',
    turn: 3,
    turnIndex: 2,
    startedAt: 1_000,
    endedAt: 2_000,
    outcome: 'completed',
    contextKeys: [],
    activeSkill: 'room-booking',
    question: '帮我订明天下午的会议室',
    answer: ANSWER,
    items: [
      { kind: 'user', seq: 10, text: '帮我订明天下午的会议室' },
      { kind: 'skill', seq: 11, skill: 'room-booking' },
      { kind: 'tool', seq: 12, callId: 'call_1', name: 'book_room', arguments: { day: 'tomorrow', slot: '14:00' }, result: '{"room":3,"status":"booked"}', isError: false },
      { kind: 'assistant', seq: 13, text: ANSWER, byAdmission: false },
    ],
    prior: [{ turn: 2, question: '你能做什么', answer: '我可以预订会议室。' }],
    ...overrides,
  }
}

type ScriptedDimension = { status: string; score: number | null; reason: string; evidence: number[] }

/**
 * @param score - the dimension's score; null reads as not judged.
 * @param evidence - the seqs it cites.
 * @returns one dimension of a scripted output.
 */
export function scriptedDimension(score: number | null, evidence: number[] = [13]): ScriptedDimension {
  return { status: score === null ? 'unknown' : 'assessable', score, reason: '按本轮的问答判断', evidence }
}

/**
 * @param scores - task resolution, groundedness, and skill match of the room-booking capability.
 * @param overrides - root fields that differ.
 * @returns a scripted model's output, as text.
 */
export function scriptedOutput(scores: [number | null, number | null, number | null] = [5, 5, 4], overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    boundary: 'in_scope',
    summary: '按要求订好了会议室。',
    capabilities: [{ capability: ROOM_BOOKING, task_resolution: scriptedDimension(scores[0]), groundedness: scriptedDimension(scores[1], [12]), skill_match: scriptedDimension(scores[2]) }],
    context_loss: { detected: false, reason: null },
    clarification: { triggered: false, capability: null, gap: null },
    new_demand: { detected: false, label: null, goal: null },
    attributions: {},
    detail_requests: [],
    ...overrides,
  })
}
