import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { basaltServes, installBasaltFamily } from '../installed.ts'
import { layoutAgentflowOnBasalt } from './layout.ts'
import { renderStagedAgentflow } from './svg.ts'

installBasaltFamily('agentflow', { layout: layoutAgentflowOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer((request, diagnostics) => basaltServes('agentflow') ? renderStagedAgentflow(request, diagnostics) : undefined)

export { renderStagedAgentflow }
