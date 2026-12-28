/**
 * The endpoints that turn an issue into an eval case, for an editor or an
 * admin. `flywheel/issues/:id/case-draft` answers the draft of an issue's
 * case, redacted: read off the session log, or the model's once that is
 * ready; it holds the names of the request context the case needs and never
 * a value. `POST flywheel/issues/case-drafts` queues the model's draft of
 * several issues for the scoring process. `POST flywheel/issues/cases` writes
 * each case into the agent's `evals/` directory, one file per case, after
 * redacting its texts and refusing a context value a redaction would match;
 * a file the eval runner does not accept is removed again. An issue gets one
 * case: an existing file is never replaced. Every change is written to the
 * audit log.
 * @module @lyteboat/studio-api/studio-flywheel-case-routes
 */

import {
  studioFlywheelCaseDraftsRequestSchema, studioFlywheelCaseWriteRequestSchema,
  type StudioFlywheelCaseDraftAnswer, type StudioFlywheelCaseDraftsAnswer, type StudioFlywheelCaseWriteAnswer,
} from '@lyteboat/contracts/studio-flywheel'
import type { StudioApiCall, StudioApiRoute } from './studio-api-router.ts'
import { removeStudioFlywheelCaseFile, studioFlywheelCaseIdOf, writeStudioFlywheelCaseFile } from './studio-flywheel-case-file.ts'
import { assertStudioFlywheelAgentScorable } from './studio-flywheel-query.ts'
import { redactStudioFlywheelText } from './studio-flywheel-redaction.ts'
import type { StudioFlywheelServices } from './studio-flywheel-services.ts'

type StudioFlywheelCaseServices = Pick<StudioFlywheelServices, 'agents' | 'issues' | 'cases' | 'catalog' | 'sessions' | 'records' | 'redactions' | 'audit' | 'workerStaleMs'>

function flywheelCaseDraft(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseDraftAnswer> {
  void [services, call, redactStudioFlywheelText]
  throw new Error('not implemented')
}

function requestFlywheelCaseDrafts(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseDraftsAnswer> {
  void [services, call, studioFlywheelCaseDraftsRequestSchema, assertStudioFlywheelAgentScorable]
  throw new Error('not implemented')
}

function writeFlywheelCases(services: StudioFlywheelCaseServices, call: StudioApiCall): Promise<StudioFlywheelCaseWriteAnswer> {
  void [services, call, studioFlywheelCaseWriteRequestSchema, studioFlywheelCaseIdOf, writeStudioFlywheelCaseFile, removeStudioFlywheelCaseFile]
  throw new Error('not implemented')
}

/**
 * The routes.
 * @param services - the flywheel's store services, the agent catalog, the session logs, the eval case files, the redactions, the audit log, and how old a scoring process's heartbeat may be.
 */
export function studioFlywheelCaseRoutes(services: StudioFlywheelCaseServices): StudioApiRoute[] {
  return [
    { method: 'GET', path: 'flywheel/issues/:id/case-draft', access: 'editor', handle: call => flywheelCaseDraft(services, call) },
    { method: 'POST', path: 'flywheel/issues/case-drafts', access: 'editor', handle: call => requestFlywheelCaseDrafts(services, call) },
    { method: 'POST', path: 'flywheel/issues/cases', access: 'editor', handle: call => writeFlywheelCases(services, call) },
  ]
}
