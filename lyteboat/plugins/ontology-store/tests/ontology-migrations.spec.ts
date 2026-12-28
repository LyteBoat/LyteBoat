/**
 * The ontology's migrations as the statements a dialect is handed: one
 * `create table` per migration, with the table's indexes inside it.
 */
import { describe, expect, test } from 'vitest'
import { mountOntologyStore } from './fixtures/ontology-store-host.ts'

const INDEXES_BY_TABLE = {
  ontology_executions: [
    'constraint "ontology_executions_request_key" unique ("agent_id", "request_key")',
    'constraint "ontology_executions_fingerprint" unique ("agent_id", "fingerprint", "execution_id")',
  ],
  ontology_run_paths: ['constraint "ontology_run_paths_domain" unique ("domain", "path_key")'],
  ontology_runs: [
    'constraint "ontology_runs_tally" unique ("domain", "source", "created_at", "agent_id", "attempt_key", "execution_id", "applied", "path_key", "run_id")',
    'constraint "ontology_runs_attempt" unique ("agent_id", "attempt_key", "execution_id", "path_key", "run_id")',
    'constraint "ontology_runs_execution" unique ("agent_id", "execution_id", "run_id")',
    'constraint "ontology_runs_created_at" unique ("created_at", "agent_id", "run_id")',
  ],
}

describe('ontologyStore.exportDdl', () => {
  test('each migration is one create table if not exists statement that carries the table\'s indexes as unique constraints', async () => {
    const ddl = await (await mountOntologyStore()).ontologyStore.exportDdl()
    const statements = ddl.split('\n').filter(line => line !== '' && !line.startsWith('--'))

    expect(statements.map(statement => statement.slice(0, statement.indexOf('(')).trim())).toEqual(Object.keys(INDEXES_BY_TABLE).map(table => `create table if not exists "${table}"`))
    for (const [index, indexes] of Object.values(INDEXES_BY_TABLE).entries()) {
      for (const constraint of indexes) expect(statements[index]).toContain(constraint)
      expect(statements[index]?.match(/constraint "\w+" unique/gu) ?? []).toHaveLength(indexes.length)
    }
  })
})
