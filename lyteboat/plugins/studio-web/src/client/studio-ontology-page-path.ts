/**
 * The ontology page's URLs. The domain being read and the selected definition
 * are in the URL, so a reload or a shared link keeps them. The definitions tab
 * and the run tab have a URL each and write the selection the same way.
 * @module @lyteboat/studio-web/client/studio-ontology-page-path
 */

export const STUDIO_ONTOLOGY_PAGE_PATH = '/ontology'
export const STUDIO_ONTOLOGY_RUNS_PATH = `${STUDIO_ONTOLOGY_PAGE_PATH}/runs`
export const STUDIO_ONTOLOGY_ISSUES_PATH = `${STUDIO_ONTOLOGY_PAGE_PATH}/checks`

type StudioOntologyGraphTabPath = typeof STUDIO_ONTOLOGY_PAGE_PATH | typeof STUDIO_ONTOLOGY_RUNS_PATH

export function studioOntologyDomainPath(tab: StudioOntologyGraphTabPath, domain: string): string {
  return `${tab}?${new URLSearchParams({ domain })}`
}

export function studioOntologyNodePath(tab: StudioOntologyGraphTabPath, nodeId: string): string {
  return `${tab}?${new URLSearchParams({ node: nodeId })}`
}
