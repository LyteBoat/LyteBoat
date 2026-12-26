/**
 * What the run tab loads: the counts of a period, and the latest few runs once
 * something is opened.
 * @module @lyteboat/studio-web/client/studio-ontology-run-loading
 */

import { useEffect, useState } from 'react'
import type { StudioOntologyRecentRun, StudioOntologyRunsAnswer } from '@lyteboat/contracts/studio'
import { studioApi, type StudioOntologyRecentScope } from './studio-api-client.ts'
import { studioOntologyRunSince, type StudioOntologyRunPeriod } from './studio-ontology-run-traffic.ts'

export interface StudioOntologyRunsLoad {
  /** A change of period keeps the earlier counts until the new ones arrive; null after a change of domain or a failed load. */
  loaded: { domain: string; since: number; view: StudioOntologyRunsAnswer } | null
  loading: boolean
  failed: boolean
  retry: () => void
}

/**
 * The run tab's counts. Loads again whenever the tab opens, the domain changes, or the period changes.
 * @param onRuns - whether the run tab is open; nothing loads while it is not.
 * @param domain - the domain being read.
 * @param period - the period picked.
 */
export function useStudioOntologyRuns(onRuns: boolean, domain: string, period: StudioOntologyRunPeriod): StudioOntologyRunsLoad {
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<StudioOntologyRunsLoad['loaded']>(null)
  const [settled, setSettled] = useState<{ request: string; failed: boolean } | null>(null)
  const request = `${String(onRuns)}|${domain}|${period}|${String(attempt)}`

  useEffect(() => {
    if (!onRuns || domain === '') return
    let current = true
    const since = studioOntologyRunSince(period, new Date())
    studioApi.ontologyRuns(domain, since).then(
      (view) => {
        if (!current) return
        setLoaded({ domain, since, view })
        setSettled({ request, failed: false })
      },
      () => { if (current) setSettled({ request, failed: true }) },
    )
    return () => {
      current = false
      setSettled(null)
    }
  }, [domain, onRuns, period, request])

  const failed = settled?.request === request && settled.failed
  return {
    loaded: loaded?.domain === domain && !failed ? loaded : null,
    loading: settled?.request !== request,
    failed,
    retry: () => setAttempt(count => count + 1),
  }
}

/**
 * The latest few runs of a scope; they load again when the counts are replaced.
 * @param loaded - the counts they belong to.
 * @param scope - one action, or one line.
 * @returns the runs, null until they arrive, and whether the load failed.
 */
export function useRecentStudioOntologyRuns(
  { domain, since, view }: NonNullable<StudioOntologyRunsLoad['loaded']>, scope: StudioOntologyRecentScope,
): { runs: StudioOntologyRecentRun[] | null; failed: boolean } {
  const [answer, setAnswer] = useState<{ asked: string; view: StudioOntologyRunsAnswer; runs: StudioOntologyRecentRun[] | null } | null>(null)
  const asked = JSON.stringify(scope)

  useEffect(() => {
    let current = true
    // `asked` is this hook's own serialization of a scope.
    studioApi.ontologyRecentRuns(domain, since, JSON.parse(asked) as StudioOntologyRecentScope).then(
      ({ runs }) => { if (current) setAnswer({ asked, view, runs }) },
      () => { if (current) setAnswer({ asked, view, runs: null }) },
    )
    return () => { current = false }
  }, [asked, domain, since, view])

  const current = answer?.asked === asked && answer.view === view ? answer : null
  return { runs: current?.runs ?? null, failed: current !== null && current.runs === null }
}
