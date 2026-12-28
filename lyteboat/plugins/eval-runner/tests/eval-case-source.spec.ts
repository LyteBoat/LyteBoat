/**
 * The `source` of an eval case: the served turn a case was written from. The
 * loader reads it strictly, and it changes nothing of what the case sends and
 * checks.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import { loadEvalCases } from '../src/eval-case.ts'

const TURNS = [
  '    turns:',
  '      - message: where is last month\'s record',
  '      - message: look it up for me',
  '        expect: { skill: record-lookup, tools: { called: [search_records] } }',
]

function caseFile(name: string, caseLines: string[]): string {
  const file = join(lyteboatTempDir('eval-case-source'), name)
  writeFileSync(file, ['cases:', ...caseLines, ...TURNS, ''].join('\n'))
  return file
}

describe('loadEvalCases', () => {
  it('reads a case that names the turn it was written from with the turns and expectations of one that does not', () => {
    const plain = caseFile('plain.yml', ['  - id: record-case', '    context: { customer: test-customer-1 }'])
    const sourced = caseFile('sourced.yml', ['  - id: record-case', '    source: { session_id: 0f3c9a, turn: 4 }', '    context: { customer: test-customer-1 }'])

    const [withoutSource] = loadEvalCases([plain])
    const [withSource] = loadEvalCases([sourced])

    expect(withSource).toEqual({ ...withoutSource, source: { session_id: '0f3c9a', turn: 4 } })
    expect(withoutSource).not.toHaveProperty('source')
    expect(withSource?.turns.map(turn => turn.expect)).toEqual([{}, { skill: 'record-lookup', tools: { called: ['search_records'] } }])
  })

  it('refuses an unknown key inside a case\'s source, and a source without its turn, naming the file', () => {
    const unknownKey = caseFile('unknown-source-key.yml', ['  - id: record-case', '    source: { session_id: 0f3c9a, turn: 4, agent: desk }'])
    const noTurn = caseFile('source-without-turn.yml', ['  - id: record-case', '    source: { session_id: 0f3c9a }'])

    expect(() => loadEvalCases([unknownKey])).toThrow(/unknown-source-key\.yml: cases\.0\.source: Unrecognized key: "agent"/u)
    expect(() => loadEvalCases([noTurn])).toThrow(/source-without-turn\.yml: cases\.0\.source\.turn: /u)
  })
})
