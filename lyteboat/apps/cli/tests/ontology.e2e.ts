/**
 * `lyteboat ontology` on the built launcher: `build` prints a fixture
 * ontology's domain as one result object (exit 0), `search` prints the node a
 * phrase names as text, and an `--ontology` that is no directory is a usage
 * error (exit 2). No model is called.
 */
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'
import { runLyteboat } from './support/lyteboat-process.ts'

const ONTOLOGY = fileURLToPath(new URL('./fixtures/ontology', import.meta.url))

describe('lyteboat ontology (built bin)', () => {
  const scratch = createLyteboatScratch('ontology-smoke')

  afterAll(() => {
    scratch.remove()
  })

  it('builds an ontology and prints its domains as one result object', async () => {
    const { home, workspace } = scratch.run('build')
    const run = await runLyteboat(['ontology', 'build', '--ontology', ONTOLOGY, '--result', 'json'], { cwd: workspace, env: { LYTEBOAT_HOME: home } })

    expect(run.code, run.stderr).toBe(0)
    expect(JSON.parse(run.stdout)).toMatchObject({ command: 'build', nodes: 3, domains: [{ name: 'library', label: '图书馆', nodeCounts: { object: 1, provider: 1, rule: 1 } }], errors: 0 })
  })

  it('finds the node a phrase names', async () => {
    const { home, workspace } = scratch.run('search')
    const run = await runLyteboat(['ontology', 'search', '续借', '--ontology', ONTOLOGY], { cwd: workspace, env: { LYTEBOAT_HOME: home } })

    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout).toBe('ID\t种类\t中文名\t命中的字\t说明\nlibrary.loan_renewable\trule\t还能续借\t续借\t一本书最多续借两次。\n')
  })

  it('is a usage error when --ontology is no directory', async () => {
    const { home, workspace } = scratch.run('missing')
    const run = await runLyteboat(['ontology', 'check', '--ontology', `${ONTOLOGY}/no-such-directory`], { cwd: workspace, env: { LYTEBOAT_HOME: home } })

    expect(run.code).toBe(2)
    expect(run.stderr).toContain('error: --ontology directory not found')
  })
})
