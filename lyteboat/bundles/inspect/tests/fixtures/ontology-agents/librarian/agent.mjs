// The librarian agent's definition: a persona and the library domain of the
// fixture ontology.
import { lyteboatAgentDef } from '@lyteboat/agent-definition'

export default lyteboatAgentDef({
  agentId: 'librarian',
  agentName: 'Librarian',
  persona: { prefix: 'You are INSPECT-LIBRARIAN, a test agent powered by the {{model}} model.' },
  ontology: { domains: ['library'] },
})
