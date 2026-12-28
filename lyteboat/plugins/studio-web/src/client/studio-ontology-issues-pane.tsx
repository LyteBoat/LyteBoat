/**
 * The checks tab: what to change in the ontology's code, each with its file,
 * line, and fix. A service with an error does not start, so everything here is
 * a warning.
 * @module @lyteboat/studio-web/client/studio-ontology-issues-pane
 */

import { Link } from 'react-router-dom'
import type { StudioOntologyPageIssue } from '@lyteboat/contracts/studio'
import type { StudioOntologyIndex } from './studio-ontology-graph-scope.ts'
import { STUDIO_ONTOLOGY_PAGE_PATH, studioOntologyNodePath } from './studio-ontology-page-path.ts'

export function StudioOntologyIssuesPane({ issues, index }: { issues: StudioOntologyPageIssue[]; index: StudioOntologyIndex }) {
  if (issues.length === 0) return <div className="ontology-notice">没有要改的</div>
  return (
    <ul className="ontology-issues">
      {issues.map(issue => {
        const node = index.nodes.get(issue.nodeId)
        return (
          <li key={`${issue.code}|${issue.nodeId}|${issue.location}|${issue.message}`}>
            <span className="badge warn">警告</span>
            <div className="ontology-issue-text">
              <div>{issue.message}</div>
              {issue.hint && <div className="ontology-dim">{issue.hint}</div>}
              <div className="ontology-issue-where">
                {node && <Link to={studioOntologyNodePath(STUDIO_ONTOLOGY_PAGE_PATH, node.id)}>{node.label}</Link>}
                {issue.location && <span className="ontology-mono ontology-sub">{issue.location}</span>}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
