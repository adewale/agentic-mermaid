import { graphPlacementCertificate } from '../../graph/staged-placement.ts'
import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutAgentflowOnBasalt } from './layout.ts'
import { renderStagedAgentflow } from './svg.ts'

installBasaltFamily('agentflow', { layout: layoutAgentflowOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer(renderStagedAgentflow, ['agentflow'], graphPlacementCertificate)

export { renderStagedAgentflow }
