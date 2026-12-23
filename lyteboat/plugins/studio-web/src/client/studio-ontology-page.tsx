/**
 * 山海图, the ontology's page: a placeholder, so the entry in the top bar has
 * somewhere to land.
 * @module @lyteboat/studio-web/client/studio-ontology-page
 */

/** The page at `/ontology`. */
export function StudioOntologyPage() {
  return (
    <div className="workspace-page ontology-page">
      <div className="ontology-page-empty">
        <strong>本体建设中</strong>
        <span>用来写清业务里的对象、关系和动作，智能体直接在上面工作。</span>
      </div>
    </div>
  )
}
