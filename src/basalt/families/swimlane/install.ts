import { basaltGraphKitSelected, installStagedGraphicalRenderer } from '../../../render-options-snapshot.ts'
import { installBasaltFamily } from '../installed.ts'
import { layoutSwimlaneOnBasalt } from './layout.ts'
import { renderStagedSwimlane } from './svg.ts'

installBasaltFamily('swimlane', { layout: layoutSwimlaneOnBasalt })
installStagedGraphicalRenderer((request, diagnostics) => basaltGraphKitSelected('swimlane') ? renderStagedSwimlane(request, diagnostics) : undefined)

export { renderStagedSwimlane }
