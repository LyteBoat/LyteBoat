import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { compileOntology, OntologyLoadRefused } from '../src/ontology-compiler.ts'

const ROOTS = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ontology-roots')

function rootOf(name: string): string {
  return join(ROOTS, name)
}

test('compileOntology registers a domain in source order when its files are plain JavaScript modules', async () => {
  const compilation = await compileOntology(rootOf('library'))

  expect(compilation.errors).toEqual([])
  expect(compilation.graph.domains).toEqual([{ name: 'library', label: '图书馆', description: '借书和续借。' }])
  // A module namespace lists its exports alphabetically; the graph keeps the order the file declares them in.
  expect(compilation.graph.nodesOf(['object', 'business_dictionary', 'rule', 'calculation', 'gateway', 'action', 'provider']).map(node => node.nodeId)).toEqual([
    'library.Loan',
    'library.MAX_LOAN_DAYS',
    'library.loan_owned_by_actor',
    'library.overdue_days',
    'library.loan_not_overdue',
    'library.LibraryDesk',
    'library.RenewLoan',
    'library.LoanSource',
  ])
  expect(compilation.graph.node('library.loan_not_overdue')).toMatchObject({ filePath: 'library/src/loans.mjs', startLine: 42 })
  expect(() => compilation.requireLoadable()).not.toThrow()
})

test('compileOntology warns about the rule no test calls and not about the one a test in tests/ calls', async () => {
  const compilation = await compileOntology(rootOf('library'))

  expect(compilation.warnings.map(issue => [issue.code, issue.nodeId, issue.filePath, issue.line])).toEqual([
    ['W101', 'library.loan_owned_by_actor', 'library/src/loans.mjs', 25],
  ])
})

test('compileOntology gives one source one version', async () => {
  const [first, second, other] = await Promise.all([compileOntology(rootOf('library')), compileOntology(rootOf('library')), compileOntology(rootOf('impure'))])

  expect(first.graph.versionId).toMatch(/^[0-9a-f]{16}$/u)
  expect(second.graph.versionId).toBe(first.graph.versionId)
  expect(other.graph.versionId).not.toBe(first.graph.versionId)
})

test('compileOntology reports a directory with sources and no src/index as E000', async () => {
  const compilation = await compileOntology(rootOf('stray'))

  expect(compilation.issues).toEqual([expect.objectContaining({ code: 'E000', severity: 'error', filePath: 'notes', message: '目录 notes 里有源码，但没有 src/index.ts，不会被当成领域' })])
})

test('compileOntology reports the file and line where an import fails as E000', async () => {
  const compilation = await compileOntology(rootOf('broken'))

  expect(compilation.errors).toEqual([expect.objectContaining({ code: 'E000', filePath: 'shop/src/prices.mjs', line: 3 })])
  expect(compilation.errors[0]?.message).toContain('导入失败：TypeError')
  expect(() => compilation.requireLoadable()).toThrow(OntologyLoadRefused)
})

test('compileOntology reports a TypeScript domain without its build as E000', async () => {
  const compilation = await compileOntology(rootOf('unbuilt'))

  expect(compilation.errors).toEqual([expect.objectContaining({ code: 'E000', filePath: 'shop/src/index.mts', message: '没有构建：找不到 shop/lib/index.mjs' })])
})

test('compileOntology finds a rule that reaches the network, one that uses a gateway, and a call outside the ontology', async () => {
  const compilation = await compileOntology(rootOf('impure'))

  expect(compilation.issues.map(issue => [issue.code, issue.nodeId, issue.line])).toEqual([
    ['E007', 'desk.ticket_is_fresh', 20],
    ['E007', 'desk.ticket_is_closable', 39],
    ['W101', 'desk.ticket_is_fresh', 20],
    ['W101', 'desk.ticket_is_closable', 39],
    ['W102', 'desk.ticket_is_closable', 39],
    ['W103', 'desk.Ticket', 6],
    ['W105', 'desk.ticket_weight', 31],
    ['W102', '', 1],
  ])
  expect(compilation.errors.map(issue => issue.message)).toEqual([
    'desk.ticket_is_fresh 的代码用到了网络库 node:http',
    'desk.ticket_is_closable 的代码用到了业务接口 desk.TicketDesk',
  ])
  expect(compilation.issues.at(-1)).toMatchObject({ message: '领域 desk 没有中文名和说明', filePath: 'desk/src/index.mjs' })
})

test('compileOntology throws when the root is missing or holds no domain', async () => {
  await expect(compileOntology(rootOf('missing'))).rejects.toThrow('本体根目录不存在')
  await expect(compileOntology(rootOf('empty'))).rejects.toThrow('下面一个领域都没有')
})
