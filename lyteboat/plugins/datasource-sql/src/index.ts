/**
 * @lyteboat/datasource-sql — the deployment's SQL database behind the
 * `datasourceSql` service. A plugin that owns tables opens the database with
 * its own name and migrations and gets a typed Kysely handle; this package
 * opens the connection, runs each owner's migrations under one lock, and
 * hides what differs between dialects. It knows no table of its own.
 * @module @lyteboat/datasource-sql
 */

import type { Context } from '@deepseek-ai/cordis'

export default class DatasourceSqlService {
  constructor(_ctx: Context) {
    throw new Error('lyteboat datasource sql: not implemented')
  }
}
