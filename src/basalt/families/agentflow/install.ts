import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutAgentflowOnBasalt } from './layout.ts'
import { renderStagedAgentflow, stagedAgentflowWriter } from './svg.ts'

installBasaltFamily('agentflow', { layout: layoutAgentflowOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer(stagedAgentflowWriter, ['agentflow'])

export { renderStagedAgentflow }
