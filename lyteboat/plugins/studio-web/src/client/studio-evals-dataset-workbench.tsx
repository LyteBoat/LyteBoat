/**
 * One of an agent's case files, at `/evals/:agentId/datasets/:datasetId`.
 * @module @lyteboat/studio-web/client/studio-evals-dataset-workbench
 */

import { StudioEvalsHome } from './studio-evals-home.tsx'

/** The page of the case file the route names. */
export function StudioEvalsDatasetWorkbench() {
  return <StudioEvalsHome tab="cases" />
}
