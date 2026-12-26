/**
 * The execution ledger on SQL: one agent's rows of `ontology_executions`.
 * Every write is one transaction, which holds the database's write lock from
 * its first statement, so a row read inside it cannot change before the
 * write.
 * @module @lyteboat/ontology-store/sql-ontology-execution-store
 */

import type { Kysely } from 'kysely'
import type { OntologyExecutionEntry, OntologyExecutionStore, OntologyExecutionTransition } from '@lyteboat/contracts/ontology'
import type { OntologyExecutionsTable, OntologyTables } from './ontology-tables.ts'

function ontologyExecutionEntryOf(row: OntologyExecutionsTable): OntologyExecutionEntry {
  return {
    executionId: row.execution_id,
    requestKey: row.request_key,
    fingerprint: row.fingerprint,
    agentId: row.agent_id,
    actionId: row.action_id,
    subjectId: row.subject_id,
    paramsJson: row.params_json,
    status: row.status,
    factsDigest: row.facts_digest,
    graphVersion: row.graph_version,
    sessionId: row.session_id,
    userId: row.user_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    receiptJson: row.receipt_json,
    error: row.error,
  }
}

/** The ledger of one agent. A row of another agent is never read or changed, whatever `agentId` an entry carries. */
export class SqlOntologyExecutionStore implements OntologyExecutionStore {
  /**
   * @param db - the handle on the ontology's tables.
   * @param agentId - the agent whose rows the store reads and writes.
   * @throws when `agentId` is empty.
   */
  constructor(private readonly db: Kysely<OntologyTables>, private readonly agentId: string) {
    if (agentId === '') throw new Error('lyteboat ontology store: an execution ledger needs a non-empty agentId')
  }

  createExecution(entry: OntologyExecutionEntry): Promise<OntologyExecutionEntry> {
    return this.db.transaction().execute(async (trx) => {
      const ledger = new SqlOntologyExecutionStore(trx, this.agentId)
      const existing = await ledger.getExecutionByRequestKey(entry.requestKey)
      if (existing !== undefined) return existing
      if (await ledger.getExecution(entry.executionId) !== undefined) throw new Error(`lyteboat ontology store: executionId ${entry.executionId} belongs to another request key`)
      const stored = { ...entry, agentId: this.agentId }
      await trx.insertInto('ontology_executions').values({
        agent_id: stored.agentId,
        execution_id: stored.executionId,
        request_key: stored.requestKey,
        fingerprint: stored.fingerprint,
        action_id: stored.actionId,
        subject_id: stored.subjectId,
        params_json: stored.paramsJson,
        status: stored.status,
        facts_digest: stored.factsDigest,
        graph_version: stored.graphVersion,
        session_id: stored.sessionId,
        user_id: stored.userId,
        receipt_json: stored.receiptJson,
        error: stored.error,
        created_at: stored.createdAt,
        updated_at: stored.updatedAt,
      }).execute()
      return stored
    })
  }

  async getExecution(executionId: string): Promise<OntologyExecutionEntry | undefined> {
    const row = await this.db.selectFrom('ontology_executions').selectAll().where('agent_id', '=', this.agentId).where('execution_id', '=', executionId).executeTakeFirst()
    return row === undefined ? undefined : ontologyExecutionEntryOf(row)
  }

  async getExecutionByRequestKey(requestKey: string): Promise<OntologyExecutionEntry | undefined> {
    const row = await this.db.selectFrom('ontology_executions').selectAll().where('agent_id', '=', this.agentId).where('request_key', '=', requestKey).executeTakeFirst()
    return row === undefined ? undefined : ontologyExecutionEntryOf(row)
  }

  async findExecutionsByFingerprint(fingerprint: string, statuses: readonly string[]): Promise<OntologyExecutionEntry[]> {
    // No dialect agrees on an empty `in ()`; no status matches none.
    if (statuses.length === 0) return []
    const rows = await this.db.selectFrom('ontology_executions').selectAll()
      .where('agent_id', '=', this.agentId).where('fingerprint', '=', fingerprint).where('status', 'in', statuses)
      .orderBy('created_at', 'desc').orderBy('execution_id')
      .execute()
    return rows.map(ontologyExecutionEntryOf)
  }

  transitionExecution(executionId: string, fromStatus: string, toStatus: string, transition: OntologyExecutionTransition): Promise<boolean> {
    return this.db.transaction().execute(async (trx) => {
      if (transition.requestKey !== undefined) {
        const holder = await new SqlOntologyExecutionStore(trx, this.agentId).getExecutionByRequestKey(transition.requestKey)
        if (holder !== undefined && holder.executionId !== executionId) return false
      }
      // One update with the status in its condition: of concurrent calls with one `fromStatus`, the rows it changed tell which one moved.
      const moved = await trx.updateTable('ontology_executions')
        .set({
          status: toStatus,
          updated_at: transition.updatedAt,
          ...transition.receiptJson === undefined ? {} : { receipt_json: transition.receiptJson },
          ...transition.error === undefined ? {} : { error: transition.error },
          ...transition.factsDigest === undefined ? {} : { facts_digest: transition.factsDigest },
          ...transition.graphVersion === undefined ? {} : { graph_version: transition.graphVersion },
          ...transition.requestKey === undefined ? {} : { request_key: transition.requestKey },
          ...transition.paramsJson === undefined ? {} : { params_json: transition.paramsJson },
        })
        .where('agent_id', '=', this.agentId).where('execution_id', '=', executionId).where('status', '=', fromStatus)
        .executeTakeFirst()
      return moved.numUpdatedRows > 0n
    })
  }
}
