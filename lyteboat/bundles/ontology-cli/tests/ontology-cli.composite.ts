/**
 * The ontology commands in process (dsh-base, @lyteboat/base,
 * @lyteboat/ontology-cli) over fixture ontologies: `build` lists a domain's
 * nodes by kind and the checks' findings, `search` and `impact` list nodes as
 * tab-separated lines, and each prints one result object with `--result
 * json`; an error of the checks, a search without a hit, and an unknown node
 * exit 1; a directory that is no ontology root exits 2. No model is called.
 */
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { LyteboatOntologyCliResult } from '@lyteboat/contracts/cli'
import { LYTEBOAT_ONTOLOGY_CLI_BUNDLES, bootComposition, type CompositionRun } from '@lyteboat/testkit/composition'
import { createLyteboatScratch } from '@lyteboat/testkit/scratch'

const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))
const ONTOLOGY = fixture('ontology')
const LOANS_FILE = `${ONTOLOGY}/library/src/loans.mjs`

describe('lyteboat ontology (in process)', () => {
  const scratch = createLyteboatScratch('ontology-cli')
  let home: string
  let workspace: string

  const ontology = (args: readonly string[]): Promise<CompositionRun> =>
    bootComposition({ bundles: LYTEBOAT_ONTOLOGY_CLI_BUNDLES, args, cwd: workspace, home, env: {} })
  // The command's own output, as the tests wrote it one line earlier.
  const parsed = (run: CompositionRun): LyteboatOntologyCliResult => JSON.parse(run.stdout) as LyteboatOntologyCliResult

  beforeAll(() => {
    ;({ home, workspace } = scratch.run('ontology-cli'))
  })

  afterAll(() => {
    scratch.remove()
  })

  it('build prints the version, each domain\'s nodes by kind, and the checks\' warnings, and exits 0 without an error', async () => {
    const run = await ontology(['build', '--ontology', ONTOLOGY])

    expect(run.code, run.stderr).toBe(0)
    const lines = run.stdout.split('\n')
    expect(lines[0]).toMatch(/^版本 [0-9a-f]{16}，3 个节点，3 条边$/u)
    expect(lines[1]).toBe('领域\t中文名\t说明\t节点')
    expect(lines[2]).toBe('library\t图书馆\t虚构图书馆的借阅领域：一本书能不能续借。\tobject 1，provider 1，rule 1')
    expect(run.stdout).toContain(`W101 警告 ${LOANS_FILE}:24\n  规则 library.loan_renewable 没有测试调用\n  改法：`)
    expect(run.stdout.endsWith('\n0 处错误，2 处警告\n')).toBe(true)
  })

  it('build and check print one result object with --result json', async () => {
    const build = parsed(await ontology(['build', '--ontology', ONTOLOGY, '--result', 'json']))
    const check = parsed(await ontology(['check', '--result', 'json', '--ontology', ONTOLOGY]))

    expect(build).toMatchObject({
      command: 'build',
      versionId: expect.stringMatching(/^[0-9a-f]{16}$/u),
      nodes: 3,
      edges: 3,
      domains: [{ name: 'library', label: '图书馆', nodeCounts: { object: 1, provider: 1, rule: 1 } }],
      errors: 0,
      warnings: 2,
    })
    expect(check).toMatchObject({ command: 'check', errors: 0, warnings: 2 })
    if (check.command !== 'check') throw new Error('not a check result')
    expect(check.issues.map(issue => [issue.code, issue.filePath, issue.line])).toEqual([['W101', 'library/src/loans.mjs', 24], ['W103', 'library/src/loans.mjs', 10]])
  })

  it('check exits 1 and names the file when a domain fails to import', async () => {
    const run = await ontology(['check', '--ontology', fixture('broken-ontology')])

    expect(run.code).toBe(1)
    expect(run.stdout).toBe(`E000 错误 ${fixture('broken-ontology')}/library/src/index.mjs:4\n  导入失败：Error: the library is closed\n  改法：先让这个文件能单独导入\n\n1 处错误，0 处警告\n`)
  })

  it('search lists the nodes a phrase names, at most --limit of them, and exits 1 without a hit', async () => {
    const hit = await ontology(['search', '续借', '--ontology', ONTOLOGY])
    const limited = await ontology(['search', '借', '-n', '1', '--ontology', ONTOLOGY, '--result', 'json'])
    const miss = await ontology(['search', '退货', '--ontology', ONTOLOGY])

    expect(hit.code, hit.stderr).toBe(0)
    expect(hit.stdout).toBe('ID\t种类\t中文名\t命中的字\t说明\nlibrary.loan_renewable\trule\t还能续借\t续借\t一本书最多续借两次。\n')
    expect(parsed(limited)).toMatchObject({ command: 'search', query: '借', hits: [{ nodeId: expect.stringMatching(/^library\./u) }] })
    expect(miss.code).toBe(1)
    expect(miss.stdout).toBe('没有找到\n')
  })

  it('impact lists what a change to a node touches with its layer and the node it is reached through, and exits 1 for an unknown node', async () => {
    const run = await ontology(['impact', 'library.Loan', '--ontology', ONTOLOGY])
    const json = await ontology(['impact', 'library.Loan', '--ontology', ONTOLOGY, '--result', 'json'])
    const unknown = await ontology(['impact', 'library.Shelf', '--ontology', ONTOLOGY, '--result', 'json'])

    expect(run.code, run.stderr).toBe(0)
    expect(run.stdout.split('\n')).toEqual([
      'ID\t种类\t中文名\t层\t经过\t位置',
      `library.DemoLoanSource\tprovider\t借阅数据源\t1\tlibrary.Loan\t${LOANS_FILE}:18`,
      `library.loan_renewable\trule\t还能续借\t1\tlibrary.Loan\t${LOANS_FILE}:24`,
      '',
    ])
    expect(parsed(json)).toMatchObject({
      command: 'impact',
      nodeId: 'library.Loan',
      found: true,
      nodes: [
        { nodeId: 'library.DemoLoanSource', depth: 1, viaId: 'library.Loan', filePath: 'library/src/loans.mjs', line: 18 },
        { nodeId: 'library.loan_renewable', depth: 1, viaId: 'library.Loan', filePath: 'library/src/loans.mjs', line: 24 },
      ],
      truncated: false,
    })
    expect(unknown.code).toBe(1)
    expect(parsed(unknown)).toEqual({ command: 'impact', nodeId: 'library.Shelf', found: false, nodes: [], codeNodes: [], truncated: false })
  })

  it('exits 2 when the directory holds no domain, does not exist, or a flag is wrong', async () => {
    const empty = await ontology(['check', '--ontology', fixture('empty-ontology')])
    const missing = await ontology(['check', '--ontology', fixture('no-such-directory')])
    const format = await ontology(['check', '--ontology', ONTOLOGY, '--result', 'yaml'])
    const limit = await ontology(['search', '续借', '--limit', '0', '--ontology', ONTOLOGY])

    expect(empty.code).toBe(2)
    expect(empty.stdout).toBe('')
    expect(empty.stderr).toContain(`lyteboat: ${fixture('empty-ontology')} 下面一个领域都没有`)
    expect(missing.code).toBe(2)
    expect(missing.stderr).toContain('error: --ontology directory not found')
    expect(format.code).toBe(2)
    expect(format.stderr).toContain('--result must be text or json')
    expect(limit.code).toBe(2)
    expect(limit.stderr).toContain('--limit must be a positive integer')
  })
})
