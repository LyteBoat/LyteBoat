/**
 * A sample owner's tables for the datasource's tests: a queue of rows a
 * process takes one at a time, and a later migration that adds a second table.
 */
import { sql, type Kysely } from 'kysely'
import type { DatasourceSqlMigrations } from '@lyteboat/datasource-sql'

export interface SampleTables {
  sample_tasks: {
    id: number
    status: string
    taken_by: string | null
    takes: number
  }
}

export const SAMPLE_OWNER = 'sample'

export const sampleMigrations: DatasourceSqlMigrations = {
  '0001': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('sample_tasks').ifNotExists()
        .addColumn('id', 'integer', column => column.primaryKey())
        .addColumn('status', 'varchar(16)', column => column.notNull())
        .addColumn('taken_by', 'varchar(64)')
        .addColumn('takes', 'integer', column => column.notNull())
        .execute()
      await db.schema.createIndex('sample_tasks_status').ifNotExists().on('sample_tasks').column('status').execute()
    },
  },
}

/** The same owner one release later. */
export const sampleMigrationsWithNotes: DatasourceSqlMigrations = {
  ...sampleMigrations,
  '0002': {
    up: async (db: Kysely<unknown>) => {
      await db.schema.createTable('sample_notes').ifNotExists()
        .addColumn('id', 'integer', column => column.primaryKey())
        .addColumn('body', sql`longtext`, column => column.notNull())
        .execute()
    },
  },
}
