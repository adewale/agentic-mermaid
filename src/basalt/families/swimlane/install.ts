import { graphPlacementCertificate } from '../../graph/staged-placement.ts'
import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutSwimlaneOnBasalt } from './layout.ts'
import { renderStagedSwimlane } from './svg.ts'

installBasaltFamily('swimlane', { layout: layoutSwimlaneOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer(renderStagedSwimlane, ['swimlane'], graphPlacementCertificate)

export { renderStagedSwimlane }
