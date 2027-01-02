import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { drawRetainedRoute } from '../../graph/retained-drawing.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutSwimlaneOnBasalt } from './layout.ts'
import { renderStagedSwimlane, stagedSwimlaneWriter } from './svg.ts'

installBasaltFamily('swimlane', { layout: layoutSwimlaneOnBasalt, draw: drawRetainedRoute })
installStagedGraphicalRenderer(stagedSwimlaneWriter, ['swimlane'])

export { renderStagedSwimlane }
