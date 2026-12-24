import { installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutSwimlaneOnBasalt } from './layout.ts'
import { renderStagedSwimlane } from './svg.ts'

installBasaltFamily('swimlane', { layout: layoutSwimlaneOnBasalt })
installStagedGraphicalRenderer(renderStagedSwimlane)

export { renderStagedSwimlane }
