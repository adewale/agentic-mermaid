import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { basaltServes, installBasaltFamily } from '../installed.ts'
import { layoutAgentflowOnBasalt } from './layout.ts'
import { renderStagedAgentflow } from './svg.ts'

installBasaltFamily('agentflow', { layout: layoutAgentflowOnBasalt })
installStagedGraphicalRenderer((request, diagnostics) => basaltServes('agentflow') ? renderStagedAgentflow(request, diagnostics) : undefined)

export { renderStagedAgentflow }
