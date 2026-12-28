import { expect, test } from 'vitest'
import { studioInsightReportCitationOf } from '../src/client/studio-insight-report-citation.ts'

const references = [
  { ref: 'Q1', sessionId: 'session-4c1d9e77', turn: 2 },
  { ref: 'Q2', sessionId: 'session-4c1d9e77', turn: 5 },
  { ref: 'Q10', sessionId: 'session-9b20c3f1', turn: 1 },
]

test('a quote mark of a report cites the turn of the reference it names', () => {
  expect(studioInsightReportCitationOf('[Q2]', references)).toEqual({ sessionId: 'session-4c1d9e77', turn: 5 })
  expect(studioInsightReportCitationOf('[Q10]', references)).toEqual({ sessionId: 'session-9b20c3f1', turn: 1 })
})

test('a quote mark is read whatever blank surrounds its brackets', () => {
  expect(studioInsightReportCitationOf('  [Q1]\n', references)).toEqual({ sessionId: 'session-4c1d9e77', turn: 2 })
})

test('a quote mark names its reference whole: one that only begins like it is another reference', () => {
  expect(studioInsightReportCitationOf('[Q1]', references)).toEqual({ sessionId: 'session-4c1d9e77', turn: 2 })
  expect(studioInsightReportCitationOf('[Q100]', references)).toBeNull()
})

test('a text that is no quote mark of the report cites nothing', () => {
  expect(studioInsightReportCitationOf('[Q9]', references)).toBeNull()
  expect(studioInsightReportCitationOf('Q1', references)).toBeNull()
  expect(studioInsightReportCitationOf('[]', references)).toBeNull()
  expect(studioInsightReportCitationOf('见 [Q1]', references)).toBeNull()
  expect(studioInsightReportCitationOf('', references)).toBeNull()
  expect(studioInsightReportCitationOf(null, references)).toBeNull()
  expect(studioInsightReportCitationOf('[Q1]', [])).toBeNull()
})
