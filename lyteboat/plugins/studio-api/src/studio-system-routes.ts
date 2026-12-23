/**
 * The System page's endpoint, `system/properties` (the machine, the build,
 * the environment with its secrets masked), and the configuration the pages
 * read: `config/trace-link` (the template a session's trace id fills to open
 * the tracing UI) and `config/time-zone` (the zone the Studio's days are
 * counted in).
 * @module @lyteboat/studio-api/studio-system-routes
 */

import type { StudioTimeZoneAnswer, StudioTraceLinkAnswer } from '@lyteboat/contracts/studio'
import type { StudioApiRoute } from './studio-api-router.ts'
import { studioSystemAnswer, type StudioSystemFacts } from './studio-system.ts'

/** The configuration the pages read. */
interface StudioPageConfig {
  /** The configured template, if any. */
  traceLinkTemplate: string | undefined
  timeZone: string
}

/**
 * The routes.
 * @param facts - what the System page shows besides the machine.
 */
export function studioSystemRoutes(facts: () => StudioSystemFacts, { traceLinkTemplate, timeZone }: StudioPageConfig): StudioApiRoute[] {
  const traceLink: StudioTraceLinkAnswer = traceLinkTemplate === undefined ? {} : { template: traceLinkTemplate }
  const timeZoneAnswer: StudioTimeZoneAnswer = { timeZone }
  return [
    { method: 'GET', path: 'system/properties', access: 'viewer', handle: () => studioSystemAnswer(facts()) },
    { method: 'GET', path: 'config/trace-link', access: 'viewer', handle: () => traceLink },
    { method: 'GET', path: 'config/time-zone', access: 'viewer', handle: () => timeZoneAnswer },
  ]
}
