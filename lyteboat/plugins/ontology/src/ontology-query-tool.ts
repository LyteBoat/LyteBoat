/**
 * The `ontology_query` tool: it hands the model's arguments to the agent's
 * query entry and hands the result back, with a `next` that says what the
 * model does next. It makes no business judgment of its own.
 *
 * The description, the parameter texts, and the `next` sentences are the
 * reference implementation's (`ontology_agent_tools.py`), word for word.
 * @module @lyteboat/ontology/ontology-query-tool
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@lyteboat/contracts'
import { ONTOLOGY_QUERY_TOOL_NAME } from '@lyteboat/contracts/ontology'
import { ONTOLOGY_STATUS_FORBIDDEN, ONTOLOGY_STATUS_FOUND, ONTOLOGY_STATUS_INVALID, ONTOLOGY_STATUS_NOT_FOUND, ONTOLOGY_STATUS_UNKNOWN } from './ontology-agent-query.ts'
import type { OntologyAgentQuery } from './ontology-agent-query.ts'
import { ONTOLOGY_NEXT_STEP_FIX_PARAMS } from './ontology-execution-results.ts'
import { ONTOLOGY_CALLER_PARAMS_NAME } from './ontology-fact-binding.ts'
import type { OntologyPlainObject } from './ontology-query-results.ts'
import type { OntologyResultPresenter } from './ontology-result-presenter.ts'
import { ONTOLOGY_TOOL_OUTPUT, ontologyActorOfAgent, presentedOntologyToolValue } from './ontology-tool-result.ts'
import type { OntologyRequestContextReader, OntologyToolLogger, OntologyToolValue } from './ontology-tool-result.ts'

const CANDIDATES_KEY = 'candidates'
const QUERY_NEXT_ASK_INPUT = '输入缺了：照 reason 向用户要，不替用户填，拿到再查。'
const QUERY_NEXT_DATA_NOT_FETCHED = '有数据没取到，结果不明。照 reason 告诉用户缺什么，不自己推断，请用户稍后再试。'
const QUERY_NEXT_FORBIDDEN = '当前用户不能看这个对象。把 reason 告诉用户，不换别的入口再查。'
const QUERY_NEXT_PICK_CANDIDATE = 'candidates 是按名称找到的：只有一个就拿它的 id 当 subject_id 接着查；有几个像的，问用户是哪一个，不替用户挑。'
const QUERY_NEXT_MORE_CANDIDATES = '找到的不止这些，请用户把名称说细一点。'
const QUERY_NEXT_NO_CANDIDATE = '按这个名称没找到。请用户换个说法，或者给编号。'
const QUERY_NEXT_TELL_NOTICE = 'notice 是给用户的提醒，要告诉用户。'

function isFilled(plain: JsonValue | undefined): boolean {
  if (Array.isArray(plain)) return plain.length > 0
  return plain !== undefined && plain !== null && plain !== '' && plain !== false
}

function unknownNextSteps(queryResult: OntologyPlainObject): string[] {
  if (isFilled(queryResult['param_errors'])) return [QUERY_NEXT_ASK_INPUT]
  // An entry that takes the params as given has no field to list: when they are missing, `missing` holds only the name `params`.
  const missing = Array.isArray(queryResult['missing']) ? queryResult['missing'] : []
  const steps: string[] = []
  if (missing.includes(ONTOLOGY_CALLER_PARAMS_NAME)) steps.push(QUERY_NEXT_ASK_INPUT)
  if (missing.length === 0 || missing.some(name => name !== ONTOLOGY_CALLER_PARAMS_NAME)) steps.push(QUERY_NEXT_DATA_NOT_FETCHED)
  return steps
}

/**
 * Add `next` after `reason`: what to do next, empty for a status that needs
 * no word. `unknown` and `forbidden` have one; `invalid` only when the params
 * were wrong, for the model to fix by itself; a search by name says how to
 * use the candidates.
 * @param queryResult - a query's result.
 * @returns the result with `next` right behind `reason`.
 */
export function withOntologyQueryNextStep(queryResult: OntologyPlainObject): OntologyPlainObject {
  const status = queryResult['status']
  const steps: string[] = []
  if (status === ONTOLOGY_STATUS_INVALID && isFilled(queryResult['param_errors'])) steps.push(ONTOLOGY_NEXT_STEP_FIX_PARAMS)
  if (Object.hasOwn(queryResult, CANDIDATES_KEY) && status === ONTOLOGY_STATUS_FOUND) {
    steps.push(QUERY_NEXT_PICK_CANDIDATE)
    if (queryResult['truncated'] === true) steps.push(QUERY_NEXT_MORE_CANDIDATES)
  }
  if (Object.hasOwn(queryResult, CANDIDATES_KEY) && status === ONTOLOGY_STATUS_NOT_FOUND) steps.push(QUERY_NEXT_NO_CANDIDATE)
  if (isFilled(queryResult['notice'])) steps.push(QUERY_NEXT_TELL_NOTICE)
  if (status === ONTOLOGY_STATUS_FORBIDDEN) steps.push(QUERY_NEXT_FORBIDDEN)
  if (status === ONTOLOGY_STATUS_UNKNOWN) steps.push(...unknownNextSteps(queryResult))
  const withNext: OntologyPlainObject = {}
  for (const [key, inner] of Object.entries(queryResult)) {
    withNext[key] = inner
    if (key === 'reason') withNext['next'] = steps.join('')
  }
  return withNext
}

/** What the query tool is built on besides the agent's query entry. */
interface OntologyQueryToolDeps {
  /** Names the current user: the owner and the request context of the calling agent's session. */
  requestContext: OntologyRequestContextReader
  /** The agent's presenter, if it has one. */
  presenter?: OntologyResultPresenter
  logger?: OntologyToolLogger
}

/**
 * Define `ontology_query`: read by the catalog — an object, a link, a calculation, a rule, a business dictionary entry, or objects by name. Read-only.
 * @param agentQuery - the agent's query entry, built with internal nodes hidden.
 * @param toolDeps - the request context that names the current user, and the agent's presenter.
 * @returns the tool definition.
 */
export function createOntologyQueryTool(agentQuery: OntologyAgentQuery, toolDeps: OntologyQueryToolDeps): ToolDefinition {
  return defineTool({
    name: ONTOLOGY_QUERY_TOOL_NAME,
    description:
      '按业务目录查数，只读。target 是对象时读出这个对象，是关系时读出另一头的对象，'
      + '是计算时算出结果，是规则时判通过、拒绝还是未知，是业务字典时读出它的值。'
      + '填了 find 就按名称找对象，交回候选。'
      + 'unknown 是数没取到，不代表没有；next 写着下一步怎么做。',
    parameters: {
      target: {
        type: 'string',
        required: true,
        description: '对象、计算、规则或业务字典的 ID，取自系统提示词的目录或 ontology_discover 的结果。读关系时写成「对象 ID.关系名」',
      },
      subject_id: {
        type: 'string',
        description: '查的是哪一个对象：它在业务里的编号，不是目录里的 ID。计算、规则和关系填它们所属对象的编号，编号叫什么见目录里对象那一行。读业务字典和用 find 时不填',
      },
      params: {
        type: 'object',
        additionalProperties: true,
        description: '计算或规则的输入，键是输入的名字，照目录里这条入口的「输入」填。入口没有「输入」，或者读的是对象和关系，就不填',
      },
      find: {
        type: 'string',
        description: '用户说的名称。只知道名称、不知道编号时填它，target 填对象的 ID；只有目录里标了 find 的对象能这样找',
      },
    },
    output: ONTOLOGY_TOOL_OUTPUT,
    execute: async (args, exec): Promise<OntologyToolValue> => {
      const target = args.target.trim()
      const subjectId = (args.subject_id ?? '').trim()
      const actor = ontologyActorOfAgent(exec.agent, toolDeps.requestContext)
      const queryResult = await agentQuery.query(target, { subjectId, params: args.params, find: (args.find ?? '').trim(), ...actor === undefined ? {} : { actor } })
      return presentedOntologyToolValue(
        { toolName: ONTOLOGY_QUERY_TOOL_NAME, toolArgs: args, exec, presenter: toolDeps.presenter, logger: toolDeps.logger },
        { target, subject_id: subjectId, ...withOntologyQueryNextStep(queryResult) },
      )
    },
  })
}
