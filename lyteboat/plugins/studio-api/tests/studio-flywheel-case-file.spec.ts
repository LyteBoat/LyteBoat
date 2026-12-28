/**
 * An issue's eval case as a file in the agent's directory: the file the eval
 * runner's records load, texts YAML reads specially read back as written,
 * the file that is never replaced, the directory that must stay inside the
 * agent's and be a directory, and the removal of a file that was written.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { FlywheelIssue } from '@lyteboat/contracts/flywheel'
import EvalRecordsService, { type EvalCaseFileListing } from '@lyteboat/eval-runner/records'
import { MockAdapter, createLyteboatUnitHost } from '@lyteboat/testkit'
import { lyteboatTempDir } from '@lyteboat/testkit/scratch'
import { removeStudioFlywheelCaseFile, studioFlywheelCaseFileOf, studioFlywheelCaseIdOf, writeStudioFlywheelCaseFile } from '../src/studio-flywheel-case-file.ts'

const ISSUE: FlywheelIssue = {
  id: '3f9a1c0b7d2e4a5b8c6d7e8f9a0b1c2d', reviewId: 'r1', agentId: 'alpha', sessionId: '0f3c9a', turn: 4, askedAt: 1_000,
  judgeStatus: 'done', confirmState: 'confirmed', status: 'confirmed',
}
const CASE_ID = 'flywheel-3f9a1c0b7d2e'
const CASE_FILE = `evals/${CASE_ID}.yml`

const CONTENT = {
  context: { account: 'test-account-1', tier: 2 },
  turns: [{ message: 'where is last month\'s record' }, { message: 'my number is {{PHONE}}, look it up: yes' }],
  expect: { skill: 'record-lookup', tools: { called: ['search_records'] }, text: { includes: ['{{PHONE}}'] } },
}

function agentDirectory(): string {
  const agentDir = join(lyteboatTempDir('studio-flywheel-case-file'), 'alpha')
  mkdirSync(agentDir)
  return agentDir
}

/** The agent's case files as the eval runner's records read them. */
async function loadedCases(agentDir: string): Promise<EvalCaseFileListing[]> {
  const ctx = await createLyteboatUnitHost(new MockAdapter([]))
  await ctx.plugin(EvalRecordsService, { dir: join(agentDir, '..', 'eval-runs') })
  return ctx.evalRecords.cases(agentDir)
}

describe('studioFlywheelCaseIdOf', () => {
  test('names the case by the head of the issue\'s id, and its file under evals/', () => {
    expect(studioFlywheelCaseIdOf(ISSUE)).toBe(CASE_ID)
    expect(studioFlywheelCaseFileOf(CASE_ID)).toBe(CASE_FILE)
  })
})

describe('writeStudioFlywheelCaseFile', () => {
  test('creates evals/ and writes a file the eval runner loads with the case\'s id, source, context, and the expectations on its last turn', async () => {
    const agentDir = agentDirectory()

    const write = await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    expect(write).toEqual({ written: true, caseId: CASE_ID, file: CASE_FILE })
    expect(await loadedCases(agentDir)).toEqual([{
      file: join(agentDir, CASE_FILE),
      cases: [{
        id: CASE_ID,
        source: { session_id: '0f3c9a', turn: 4 },
        context: { account: 'test-account-1', tier: 2 },
        turns: [
          { message: 'where is last month\'s record', expect: {} },
          { message: 'my number is {{PHONE}}, look it up: yes', expect: { skill: 'record-lookup', tools: { called: ['search_records'] }, text: { includes: ['{{PHONE}}'] } } },
        ],
      }],
    }])
  })

  test('writes no context into a case that needs none', async () => {
    const agentDir = agentDirectory()

    await writeStudioFlywheelCaseFile(agentDir, ISSUE, { ...CONTENT, context: {} })

    const [listing] = await loadedCases(agentDir)
    expect(listing?.error).toBeUndefined()
    expect(listing?.cases[0]).not.toHaveProperty('context')
  })

  test('keeps a session id of digits a text, so the file still loads', async () => {
    const agentDir = agentDirectory()

    await writeStudioFlywheelCaseFile(agentDir, { ...ISSUE, sessionId: '20260310' }, CONTENT)

    expect((await loadedCases(agentDir))[0]).toMatchObject({ cases: [{ source: { session_id: '20260310', turn: 4 } }] })
  })

  test.each([
    ['a document marker', '---'],
    ['a document marker with a second document after it', '--- \n- id: other\n  turns: []'],
    ['an anchor and an alias', '&a *a'],
    ['a tag', '!!binary aGVsbG8='],
    ['several lines with blank and indented ones', 'first\n\n\nthird\n  indented\n\ttabbed\n'],
    ['control characters', 'bell \u0007 and nul \u0000 and separators \u2028\u2029'],
    ['a text YAML would read as another type', 'null'],
  ])('writes %s so the eval runner reads back the same text, in a message, a context value, a context key, and an expectation', async (_kind, text) => {
    const agentDir = agentDirectory()
    const content = { context: { account: text, nested: { [text]: [text] } }, turns: [{ message: text }, { message: `last ${text}` }], expect: { text: { includes: [text] } } }

    const write = await writeStudioFlywheelCaseFile(agentDir, ISSUE, content)

    expect(write).toMatchObject({ written: true })
    expect(await loadedCases(agentDir)).toEqual([{
      file: join(agentDir, CASE_FILE),
      cases: [{ id: CASE_ID, source: { session_id: '0f3c9a', turn: 4 }, context: content.context, turns: [{ message: text, expect: {} }, { message: `last ${text}`, expect: content.expect }] }],
    }])
  })

  test('answers a conflict and leaves the first file byte for byte when the issue\'s case is written a second time', async () => {
    const agentDir = agentDirectory()
    await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)
    const first = readFileSync(join(agentDir, CASE_FILE))

    const second = await writeStudioFlywheelCaseFile(agentDir, ISSUE, { ...CONTENT, turns: [{ message: 'another question' }] })

    expect(second).toMatchObject({ written: false, reason: 'conflict' })
    expect(readFileSync(join(agentDir, CASE_FILE)).equals(first)).toBe(true)
    expect(readdirSync(join(agentDir, 'evals'))).toEqual([`${CASE_ID}.yml`])
  })

  test('refuses an evals/ that leads out of the agent\'s directory through a link, and writes nothing there', async () => {
    const agentDir = agentDirectory()
    const elsewhere = join(agentDir, '..', 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(agentDir, 'evals'))

    const write = await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    expect(write).toMatchObject({ written: false, reason: 'outside_agent' })
    expect(readdirSync(elsewhere)).toEqual([])
  })

  test('refuses an evals/ that is a link to nowhere', async () => {
    const agentDir = agentDirectory()
    symlinkSync(join(agentDir, '..', 'missing'), join(agentDir, 'evals'))

    expect(await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)).toMatchObject({ written: false, reason: 'outside_agent' })
    expect(existsSync(join(agentDir, '..', 'missing'))).toBe(false)
  })

  test('refuses an evals that is a file, and leaves the file as it was', async () => {
    const agentDir = agentDirectory()
    writeFileSync(join(agentDir, 'evals'), 'not a directory')

    const write = await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    expect(write).toEqual({ written: false, reason: 'not_a_directory', message: `evals of the agent is a file, not a directory, so ${CASE_FILE} is not written` })
    expect(readFileSync(join(agentDir, 'evals'), 'utf8')).toBe('not a directory')
  })

  test('answers a conflict and writes through no link when a link stands at the case file\'s path', async () => {
    const agentDir = agentDirectory()
    const outside = join(agentDir, '..', 'outside.yml')
    mkdirSync(join(agentDir, 'evals'))
    symlinkSync(outside, join(agentDir, CASE_FILE))

    const write = await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    expect(write).toMatchObject({ written: false, reason: 'conflict' })
    expect(existsSync(outside)).toBe(false)
  })

  test('writes into an evals/ that already holds case files and leaves them alone', async () => {
    const agentDir = agentDirectory()
    mkdirSync(join(agentDir, 'evals'))
    writeFileSync(join(agentDir, 'evals', 'smoke.yml'), 'cases:\n  - id: smoke\n    turns:\n      - message: hello\n')

    await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    const listings = await loadedCases(agentDir)
    expect(listings.map(listing => [listing.cases.map(evalCase => evalCase.id), listing.error])).toEqual([[[CASE_ID], undefined], [['smoke'], undefined]])
  })
})

describe('removeStudioFlywheelCaseFile', () => {
  test('removes the file a write made, and does nothing for a file that is gone', async () => {
    const agentDir = agentDirectory()
    await writeStudioFlywheelCaseFile(agentDir, ISSUE, CONTENT)

    await removeStudioFlywheelCaseFile(agentDir, CASE_FILE)
    await removeStudioFlywheelCaseFile(agentDir, CASE_FILE)

    expect(readdirSync(join(agentDir, 'evals'))).toEqual([])
  })
})
