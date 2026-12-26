/**
 * What the ontology store's tests share: a host with the datasource and the
 * store's two services on one database file.
 */
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import DatasourceSqlService from '@lyteboat/datasource-sql'
import OntologyStoreService from '@lyteboat/ontology-store'
import OntologyStoreRunsService from '@lyteboat/ontology-store/runs'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'

/** @returns a database file in a directory of the running test's own. */
export function ontologyDatabaseFile(): string {
  return join(lyteboatTempDir('ontology-store'), 'db', 'lyteboat.sqlite')
}

/**
 * Mount the datasource and the store's two services, as one process has them.
 * @param file - the database file.
 * @returns the host.
 */
export async function mountOntologyStore(file: string = ontologyDatabaseFile()): Promise<Context> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(DatasourceSqlService, { file })
  await ctx.plugin(OntologyStoreService)
  await ctx.plugin(OntologyStoreRunsService)
  return ctx
}
