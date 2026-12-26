/**
 * The `ontology_discover` tool: it hands the model's words to the discover
 * runner and hands the hits back. It makes no business judgment of its own.
 *
 * The description, the parameter text, and the reason are the reference
 * implementation's (`ontology_agent_tools.py`), word for word.
 * @module @lyteboat/ontology/ontology-discover-tool
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { ONTOLOGY_DISCOVER_TOOL_NAME } from '@lyteboat/contracts/ontology'
import { ONTOLOGY_STATUS_FOUND, ONTOLOGY_STATUS_INVALID, ONTOLOGY_STATUS_NOT_FOUND } from './ontology-agent-query.ts'
import type { OntologyDiscoverRunner } from './ontology-discover-runner.ts'
import type { OntologyResultPresenter } from './ontology-result-presenter.ts'
import { ONTOLOGY_TOOL_OUTPUT, presentedOntologyToolValue } from './ontology-tool-result.ts'
import type { OntologyToolLogger, OntologyToolValue } from './ontology-tool-result.ts'

/** What the discover tool is built on besides the agent's discover runner. */
interface OntologyDiscoverToolDeps {
  /** The agent's presenter, if it has one. */
  presenter?: OntologyResultPresenter | undefined
  logger?: OntologyToolLogger
}

/**
 * Define `ontology_discover`: find entries of the catalog by business words. Read-only.
 * @param discoverRunner - the agent's discover runner, built on its domains with internal nodes hidden.
 * @param toolDeps - the agent's presenter.
 * @returns the tool definition.
 */
export function createOntologyDiscoverTool(discoverRunner: OntologyDiscoverRunner, toolDeps: OntologyDiscoverToolDeps = {}): ToolDefinition {
  return defineTool({
    name: ONTOLOGY_DISCOVER_TOOL_NAME,
    description: '按业务词搜动作、计算、规则、对象和业务字典。系统提示词的目录里没有合适的入口时才搜。',
    parameters: {
      query: { type: 'string', required: true, description: '业务词，用空格隔开，不写整句，比如「逾期 天数」' },
    },
    output: ONTOLOGY_TOOL_OUTPUT,
    execute: async (args, exec): Promise<OntologyToolValue> => {
      const query = args.query.trim()
      const toolCall = { toolName: ONTOLOGY_DISCOVER_TOOL_NAME, toolArgs: args, exec, presenter: toolDeps.presenter, logger: toolDeps.logger }
      if (query === '') return presentedOntologyToolValue(toolCall, { status: ONTOLOGY_STATUS_INVALID, reason: '要填 query' })
      const found = discoverRunner.search(query)
      return presentedOntologyToolValue(toolCall, { status: found.hits.length > 0 ? ONTOLOGY_STATUS_FOUND : ONTOLOGY_STATUS_NOT_FOUND, ...found })
    },
  })
}
