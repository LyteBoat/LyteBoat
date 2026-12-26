/**
 * A rule's three-valued conclusion, the receipt of an action that went
 * through, and the error a submit function throws when the business system
 * says no.
 * @module @lyteboat/ontology/ontology-decision
 */

/** The three conclusions of a rule. */
export type OntologyDecisionOutcome = 'accept' | 'reject' | 'unknown'

/**
 * One rule's conclusion: accepted, rejected, or unknown because facts are
 * missing. `notice` is a sentence for the user that an accepted rule carries;
 * the conclusion stays accepted.
 */
export interface OntologyDecision {
  readonly outcome: OntologyDecisionOutcome
  readonly reason: string
  readonly missing: readonly string[]
  readonly notice: string
}

const decisions = new WeakSet<object>()

function decisionOf(outcome: OntologyDecisionOutcome, reason: string, missing: readonly string[], notice: string): OntologyDecision {
  const decision: OntologyDecision = Object.freeze({ outcome, reason, missing: Object.freeze([...missing]), notice })
  decisions.add(decision)
  return decision
}

/**
 * The rule passes.
 * @param reason - why it passes.
 * @param accepted - `notice`: a sentence the user is shown.
 * @returns the decision.
 */
export function accept(reason = '', accepted: { notice?: string } = {}): OntologyDecision {
  return decisionOf('accept', reason, [], accepted.notice ?? '')
}

/**
 * The rule does not pass.
 * @param reason - the sentence the user is told.
 * @returns the decision.
 */
export function reject(reason: string): OntologyDecision {
  return decisionOf('reject', reason, [], '')
}

/**
 * Facts are missing, so there is no conclusion. A calculation that cannot compute returns it too.
 * @param reason - why nothing can be concluded.
 * @param lacking - `missing`: the names of the facts that are missing.
 * @returns the decision.
 */
export function unknown(reason = '', lacking: { missing?: readonly string[] } = {}): OntologyDecision {
  return decisionOf('unknown', reason, lacking.missing ?? [], '')
}

/**
 * Whether a value came from {@link accept}, {@link reject}, or {@link unknown}.
 * @param returned - what a rule or a calculation returned.
 * @returns true for a decision.
 */
export function isOntologyDecision(returned: unknown): returned is OntologyDecision {
  return typeof returned === 'object' && returned !== null && decisions.has(returned)
}

/** The receipt of an action that went through. */
export interface OntologyReceipt {
  readonly ref: string
  readonly summary: string
  readonly changes?: readonly string[]
}

/** Thrown by an action's submit function when the business system says it did not go through; its message is the reason the user is told. */
export class OntologySubmitRefused extends Error {
  override readonly name = 'OntologySubmitRefused'
}
