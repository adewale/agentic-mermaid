import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutAgentflowOnBasalt } from './layout.ts'
import { renderStagedAgentflow } from './svg.ts'

installBasaltFamily('agentflow', { layout: layoutAgentflowOnBasalt })
installStagedGraphicalRenderer(renderStagedAgentflow)

export { renderStagedAgentflow }
