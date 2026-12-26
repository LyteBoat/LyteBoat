/**
 * Call a rule or a calculation with the facts fetched for it: when a required
 * fact is missing, the function is not called.
 * @module @lyteboat/ontology/ontology-evaluation
 */

import { isOntologyDecision, unknown } from './ontology-decision.ts'
import type { OntologyDecision } from './ontology-decision.ts'
import type { OntologyFunctionDeclaration } from './ontology-declarations.ts'

/** One call by facts: a non-empty `missing` means the function was not called. */
export interface OntologyFactCall {
  readonly missing: readonly string[]
  readonly value: unknown
}

/**
 * Call the declared function when every fact it requires is among `factValues`.
 * @param declaration - a rule's or a calculation's declaration.
 * @param factValues - the fetched facts under the keys of the declaration's `facts`; an optional fact that was not fetched is left out, and the function receives `undefined` for it.
 * @returns the function's value, or the keys of the required facts that are missing.
 */
export function callWithOntologyFacts(declaration: OntologyFunctionDeclaration, factValues: Readonly<Record<string, unknown>>): OntologyFactCall {
  const missing = Object.entries(declaration.facts).filter(([key, fact]) => fact.ontologyKind !== 'optional' && !Object.hasOwn(factValues, key)).map(([key]) => key)
  if (missing.length > 0) return { missing, value: undefined }
  return { missing: [], value: declaration.evaluate(factValues) }
}

/**
 * Judge one rule. With a required fact missing the conclusion is unknown and the rule itself is not called.
 * @param ruleName - the rule's name, for the error.
 * @param declaration - the rule's declaration.
 * @param factValues - the fetched facts under the keys of the declaration's `facts`.
 * @returns the rule's decision.
 * @throws when the rule returns something that is not a decision.
 */
export function evaluateOntologyRule(ruleName: string, declaration: OntologyFunctionDeclaration, factValues: Readonly<Record<string, unknown>>): OntologyDecision {
  const call = callWithOntologyFacts(declaration, factValues)
  if (call.missing.length > 0) return unknown(`缺少事实：${call.missing.join('、')}`, { missing: call.missing })
  if (!isOntologyDecision(call.value)) throw new TypeError(`规则 ${ruleName} 必须返回 accept、reject 或 unknown 的结果，实际返回 ${typeof call.value}`)
  return call.value
}
