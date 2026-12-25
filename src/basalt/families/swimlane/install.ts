import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { basaltServes, installBasaltFamily } from '../installed.ts'
import { layoutSwimlaneOnBasalt } from './layout.ts'
import { renderStagedSwimlane } from './svg.ts'

installBasaltFamily('swimlane', { layout: layoutSwimlaneOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer((request, diagnostics) => basaltServes('swimlane') ? renderStagedSwimlane(request, diagnostics) : undefined)

export { renderStagedSwimlane }
