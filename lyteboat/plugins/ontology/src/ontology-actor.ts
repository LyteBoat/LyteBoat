/**
 * The current user. A rule, a calculation, a submit function, and a data
 * provider receive it by naming the fact {@link ontologyActor}.
 * @module @lyteboat/ontology/ontology-actor
 */

import type { JsonValue } from '@lyteboat/contracts'

/**
 * The signed-in user behind one query or execution. `sessionId` is the
 * session it runs in, empty when there is none. `context` is what the caller
 * sent with the request (a channel, say): read-only, and the engine never
 * interprets it.
 */
export interface OntologyActor {
  readonly userId: string
  readonly sessionId: string
  readonly context: Readonly<Record<string, JsonValue>>
}

/**
 * Build an actor.
 * @param userId - the signed-in user.
 * @param sessionId - the session, empty when there is none.
 * @param requestContext - the caller's request context; copied and frozen.
 * @returns the actor.
 */
export function ontologyActorOf(userId: string, sessionId = '', requestContext: Readonly<Record<string, JsonValue>> = {}): OntologyActor {
  return Object.freeze({ userId, sessionId, context: Object.freeze({ ...requestContext }) })
}
